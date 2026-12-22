import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Clock } from "../clock.js";
import { wireExtras, type ChildMessage, type HostMessage, type WireError } from "./child.js";

/**
 * The host side of the sandbox (`docs/provider-manifest-and-sandbox.md` §2): one child process
 * under the Node permission model that runs a guest module's methods. It knows nothing about
 * providers or consumers; they bring the guest, the capabilities each call may use and the way
 * errors are rebuilt.
 */

/**
 * A capability's handler on the host, for the duration of one call. `signal` aborts when the call
 * ends (a timeout, say), so work it started (an HTTP request) stops with it (AU-1-42).
 */
export type Capability = (args: unknown, signal: AbortSignal) => Promise<unknown>;

export interface CallOptions {
  /** What the call may ask the host for, by name. Nothing else is answered. */
  readonly capabilities: Readonly<Record<string, Capability>>;
  /**
   * After this long the call fails with `SandboxTimeoutError`. Only that call: the child is
   * killed (failing the others) only when it does not answer a ping either (a stuck loop).
   */
  readonly timeoutMs: number;
}

export interface SandboxOptions {
  /** The child runtime (`child.ts` / `child.js`). */
  readonly child: URL;
  /** The guest module; with everything under `readable`, the only files the child may read. */
  readonly guest: URL;
  /** Further files or folders the guest needs to read (its own package). */
  readonly readable?: readonly string[];
  /** Arguments for the guest (`process.argv` from index 3 on). */
  readonly args?: readonly string[];
  /** Heap limit of the child, in MB. */
  readonly memoryMb: number;
  readonly clock: Clock;
  /** Rebuilds an error that crossed the boundary (the provider API's classes, say). */
  readonly rebuildError: (wire: WireError) => Error;
  /**
   * After this long without a call the child is stopped to give its memory back; the next call
   * starts it again. Default `SANDBOX_IDLE_MS`.
   */
  readonly idleMs?: number;
}

/** How long an unused child stays up: live tracking polls every 30 s and keeps it running. */
const SANDBOX_IDLE_MS = 10 * 60_000;

/** The child did not answer in time; it was stopped and starts again with the next call. */
export class SandboxTimeoutError extends Error {
  override readonly name = "SandboxTimeoutError";
}

/** The child ended while the call ran (a crash, or the heap limit). */
export class SandboxCrashedError extends Error {
  override readonly name = "SandboxCrashedError";
}

/** The child crashed too often; calls fail until the pause ends or `enable()`. */
export class SandboxDisabledError extends Error {
  override readonly name = "SandboxDisabledError";
}

/** This Node cannot confine a child's network: the core refuses to start sandboxes on it. */
class SandboxUnsupportedError extends Error {
  override readonly name = "SandboxUnsupportedError";
}

const CRASH_LIMIT = 3;
const CRASH_WINDOW_MS = 10 * 60_000;
/** After too many crashes the sandbox pauses this long, doubled each time up to the cap (AU-1-42). */
export const CRASH_PAUSE_MS = 10 * 60_000;
const CRASH_PAUSE_MAX_MS = 6 * 60 * 60_000;
/** How long a new child may take to load its guest and say it is ready. */
const START_TIMEOUT_MS = 10_000;
/** After a call timed out, how long the child has to answer a ping before it is killed. */
const PING_TIMEOUT_MS = 2000;

/** True when this Node's permission model also governs the network (`--allow-net` exists). */
function permissionModelConfinesNetwork(): boolean {
  return process.allowedNodeEnvironmentFlags.has("--allow-net");
}

interface Pending {
  readonly capabilities: Readonly<Record<string, Capability>>;
  /** Aborted when the call ends, for the capability work it started. */
  readonly ended: AbortController;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

export class Sandbox {
  #child: ChildProcess | undefined;
  #ready: Promise<ChildProcess> | undefined;
  #nextCall = 1;
  readonly #pending = new Map<number, Pending>();
  #crashes: number[] = [];
  /** Until when calls fail after too many crashes; null while on. */
  #disabledUntil: number | null = null;
  /** Pauses in a row, for the doubling; a call that succeeds after one resets it. */
  #pauses = 0;
  /** Calls not finished yet, those still waiting for the child to start included. */
  #active = 0;
  #idle: NodeJS.Timeout | undefined;
  /** The ping sent after a timeout, while its answer is awaited. */
  #ping: NodeJS.Timeout | undefined;

  constructor(private readonly options: SandboxOptions) {}

  /** Runs `method` of the guest with `args`; `options.capabilities` answer its requests. */
  async call(method: string, args: unknown, options: CallOptions): Promise<unknown> {
    if (this.#disabledUntil !== null) {
      if (this.options.clock.now().getTime() < this.#disabledUntil) {
        throw new SandboxDisabledError("The sandbox crashed too often and is paused.");
      }
      // The pause is over: try again, with a fresh crash count.
      this.#disabledUntil = null;
      this.#crashes = [];
    }
    this.#clearIdle();
    this.#active += 1;
    try {
      const value = await this.#run(method, args, options);
      if (this.#crashes.length === 0) this.#pauses = 0;
      return value;
    } finally {
      this.#active -= 1;
      if (this.#active === 0) this.#armIdle();
    }
  }

  /** Stops the child once nothing ran for `idleMs`; a call in between starts the wait again. */
  #armIdle(): void {
    this.#clearIdle();
    if (this.#child === undefined) return;
    this.#idle = setTimeout(() => {
      this.#idle = undefined;
      if (this.#active === 0) this.#kill();
    }, this.options.idleMs ?? SANDBOX_IDLE_MS);
    // The wait alone never keeps the server's process alive.
    this.#idle.unref();
  }

  #clearIdle(): void {
    clearTimeout(this.#idle);
    this.#idle = undefined;
  }

  async #run(method: string, args: unknown, options: CallOptions): Promise<unknown> {
    const child = await this.#start();
    const id = this.#nextCall++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#settle(id, new SandboxTimeoutError(`The sandbox did not finish ${method} in time.`));
        // The call is abandoned (its requests are refused from now on); the child stays for the
        // other calls unless it is stuck.
        this.#checkAlive(child);
      }, options.timeoutMs);
      const ended = new AbortController();
      this.#pending.set(id, { capabilities: options.capabilities, ended, resolve, reject, timer });
      const message: HostMessage = { type: "call", id, method, args };
      child.send(message);
    });
  }

  /** Until when calls fail after too many crashes (AU-1-42), null while on. */
  get pausedUntil(): string | null {
    const until = this.#disabledUntil;
    return until === null || until <= this.options.clock.now().getTime()
      ? null
      : new Date(until).toISOString();
  }

  /** Switches a sandbox that crashed too often back on. */
  enable(): void {
    this.#disabledUntil = null;
    this.#pauses = 0;
    this.#crashes = [];
  }

  /** Stops the child; the next call starts a new one. */
  stop(): void {
    this.#kill();
  }

  #start(): Promise<ChildProcess> {
    this.#ready ??= this.#spawn().catch((error: unknown) => {
      this.#ready = undefined;
      throw error;
    });
    return this.#ready;
  }

  #spawn(): Promise<ChildProcess> {
    if (!permissionModelConfinesNetwork()) {
      throw new SandboxUnsupportedError(
        `Node ${process.version} cannot keep a sandbox off the network; update Node.`,
      );
    }
    const readable = [
      fileURLToPath(this.options.child),
      fileURLToPath(this.options.guest),
      ...(this.options.readable ?? []).map((entry) => path.resolve(entry)),
    ];
    const args = [fileURLToPath(this.options.guest), ...(this.options.args ?? [])];
    const child = fork(fileURLToPath(this.options.child), args, {
      execArgv: [
        "--permission",
        ...readable.map((entry) => `--allow-fs-read=${entry}`),
        `--max-old-space-size=${String(this.options.memoryMb)}`,
        "--disallow-code-generation-from-strings",
      ],
      // Nothing but the IPC channel: no inherited output, no environment with secrets in it.
      env: {},
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    this.#child = child;
    return new Promise((resolve, reject) => {
      let failure: WireError | undefined;
      const timer = setTimeout(() => {
        reject(new SandboxTimeoutError("The sandbox did not start in time."));
        this.#kill();
      }, START_TIMEOUT_MS);
      child.on("message", (message: ChildMessage) => {
        if (message.type === "ready") {
          clearTimeout(timer);
          resolve(child);
          return;
        }
        if (message.type === "failed") {
          failure = message.error;
          return;
        }
        this.#onMessage(child, message);
      });
      // A failed spawn (ENOMEM on a Pi) or a send to a child that just died: without a listener
      // the `error` event would end the server (AU-1-35). The child is stopped like a crash.
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(new SandboxCrashedError(`The sandbox failed: ${error.message}`));
        if (this.#child === child) this.#kill();
      });
      child.on("exit", () => {
        clearTimeout(timer);
        reject(
          new SandboxCrashedError(
            failure === undefined
              ? "The sandbox ended before it was ready."
              : `The code did not start: ${failure.message}`,
          ),
        );
        this.#onExit(child);
      });
    });
  }

  /** Pings the child; one that does not answer in time is stuck and is killed. */
  #checkAlive(child: ChildProcess): void {
    if (this.#ping !== undefined || child !== this.#child || !child.connected) return;
    this.#ping = setTimeout(() => {
      this.#ping = undefined;
      if (child === this.#child) this.#kill();
    }, PING_TIMEOUT_MS);
    child.send({ type: "ping" } satisfies HostMessage);
  }

  #onMessage(
    child: ChildProcess,
    message: Exclude<ChildMessage, { type: "ready" } | { type: "failed" }>,
  ): void {
    if (message.type === "pong") {
      clearTimeout(this.#ping);
      this.#ping = undefined;
      return;
    }
    if (message.type === "result") {
      this.#settle(
        message.id,
        message.ok ? undefined : this.options.rebuildError(message.error),
        message.ok ? message.value : undefined,
      );
      return;
    }
    // Only the call's own capabilities: a name such as `toString` must not reach the prototype.
    const call = this.#pending.get(message.call);
    const capabilities = call?.capabilities;
    const capability =
      capabilities !== undefined && Object.hasOwn(capabilities, message.capability)
        ? capabilities[message.capability]
        : undefined;
    // A capability that throws instead of rejecting must not take the server down either.
    const answer =
      capability === undefined || call === undefined
        ? Promise.reject(new Error(`This call may not use ${message.capability}.`))
        : Promise.resolve().then(() => capability(message.args, call.ended.signal));
    void answer.then(
      (value) => {
        this.#reply(child, { type: "reply", id: message.id, ok: true, value });
      },
      (error: unknown) => {
        this.#reply(child, { type: "reply", id: message.id, ok: false, error: wireOf(error) });
      },
    );
  }

  #reply(child: ChildProcess, message: HostMessage): void {
    if (child === this.#child && child.connected) {
      child.send(message);
    }
  }

  #onExit(child: ChildProcess): void {
    // A child killed on purpose was forgotten already (`#kill`).
    if (child !== this.#child) return;
    this.#child = undefined;
    this.#ready = undefined;
    for (const id of [...this.#pending.keys()]) {
      this.#settle(id, new SandboxCrashedError("The sandbox ended during the call."));
    }
    const now = this.options.clock.now().getTime();
    this.#crashes = [...this.#crashes.filter((at) => now - at < CRASH_WINDOW_MS), now];
    if (this.#crashes.length >= CRASH_LIMIT) {
      this.#disabledUntil = now + Math.min(CRASH_PAUSE_MS * 2 ** this.#pauses, CRASH_PAUSE_MAX_MS);
      this.#pauses += 1;
    }
  }

  #settle(id: number, error: Error | undefined, value?: unknown): void {
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    clearTimeout(pending.timer);
    pending.ended.abort();
    if (error === undefined) {
      pending.resolve(value);
    } else {
      pending.reject(error);
    }
  }

  /**
   * Kills the child at once and forgets it, so the next call starts a new one even before the
   * old one's exit arrives; calls still running in it fail as crashed. Never counts as a crash.
   */
  #kill(): void {
    this.#clearIdle();
    clearTimeout(this.#ping);
    this.#ping = undefined;
    const child = this.#child;
    if (child === undefined) return;
    this.#child = undefined;
    this.#ready = undefined;
    child.kill("SIGKILL");
    for (const id of [...this.#pending.keys()]) {
      this.#settle(id, new SandboxCrashedError("The sandbox was stopped during the call."));
    }
  }
}

/** A host-side error for the child: name, message and the extras `WireError` keeps. */
function wireOf(error: unknown): WireError {
  if (!(error instanceof Error)) {
    return { name: "Error", message: String(error) };
  }
  return { name: error.name, message: error.message, ...wireExtras(error) };
}
