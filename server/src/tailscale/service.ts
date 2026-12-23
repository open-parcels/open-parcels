import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Logger } from "pino";
import type { Sleep } from "../clock.js";
import type { SettingsStore } from "../settings/store.js";
import type { CliProcess, CliResult, TailscaleCli } from "./cli.js";
import type { Tailscaled } from "./daemon.js";
import {
  combinationProblem,
  parseServe,
  parseStatus,
  resolveSettings,
  type DaemonStatus,
  type PublishMode,
  type ResolvedSettings,
  type TailscaleSettings,
} from "./state.js";

/** The container's Tailscale: the client and daemon (when TS_STATE_DIR is set) and the TS_* defaults. */
export interface TailscaleEnv {
  /** Null when Tailscale is not set up in this container. */
  readonly cli: TailscaleCli | null;
  readonly daemon: Tailscaled | null;
  /** TS_STATE_DIR is set: Tailscale was asked for, whether or not it could be installed. */
  readonly stateDirSet: boolean;
  /** The TS_* variables, with the built-in defaults for those unset. */
  readonly defaults: ResolvedSettings;
  /** TS_AUTHKEY: signs in on a start that finds the machine signed out. */
  readonly authKey: string | undefined;
}

export interface TailscaleView {
  readonly available: boolean;
  readonly stateDirSet: boolean;
  readonly settings: ResolvedSettings;
  readonly defaults: ResolvedSettings;
  /** The fields saved in the panel; the others come from the TS_* defaults. */
  readonly overridden: readonly (keyof ResolvedSettings)[];
  readonly authKeyInEnv: boolean;
  readonly status: DaemonStatus | null;
  /** What tailscaled publishes right now; null when unknown. */
  readonly published: PublishMode | null;
  readonly loginPending: boolean;
  /** Why tailscaled could not be asked; null when it answered. */
  readonly error: string | null;
}

/** tailscale refused or failed; the message is its own (it never contains the auth key). */
export class TailscaleError extends Error {
  override readonly name = "TailscaleError";
  constructor(
    readonly reason: "unavailable" | "signed_in" | "invalid" | "failed",
    message: string,
  ) {
    super(message);
  }
}

const COMMAND_MS = 30_000;
/** `tailscale up` gives up after this; the process is stopped a little later. */
const UP_TIMEOUT = "60s";
const UP_MS = 70_000;
/** How long an interactive login link stays usable. */
const LOGIN_TIMEOUT = "10m";
const LOGIN_MS = 11 * 60_000;
/** Bounded waits for tailscaled to publish a login link or the new machine name. */
const SETTLE_TRIES = 15;
const SETTLE_STEP_MS = 1000;
const LOGGED_OUT = new Set(["NeedsLogin", "NoState"]);
const SERVE_FIELDS = [
  "publish",
  "serve_port",
  "serve_protocol",
  "serve_protocol_port",
  "serve_path",
  "serve_http",
] as const satisfies readonly (keyof ResolvedSettings)[];

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

interface Deps {
  readonly env: TailscaleEnv;
  readonly settings: SettingsStore;
  readonly logger: Logger;
  readonly sleep: Sleep;
  /** Tells clients the state changed (`settings.updated`, changed `tailscale`). */
  readonly announce: () => Promise<void>;
}

/** The options both `tailscale up` and `tailscale set` take, as the panel sets them. */
function prefArgs(wanted: ResolvedSettings): string[] {
  return [
    `--hostname=${wanted.hostname}`,
    `--ssh=${String(wanted.ssh)}`,
    `--accept-routes=${String(wanted.accept_routes)}`,
    `--advertise-routes=${wanted.advertise_routes.join(",")}`,
    `--exit-node=${wanted.exit_node}`,
    `--advertise-exit-node=${String(wanted.advertise_exit_node)}`,
    "--accept-dns=false",
    ...wanted.extra_args,
  ];
}

function funnelRefused(): TailscaleError {
  return new TailscaleError(
    "failed",
    'Funnel is not allowed for this machine: add the node attribute "funnel" to the tailnet policy (ACL) first.',
  );
}

/** How often tailscaled is checked for having died. */
const WATCH_MS = 60_000;

/**
 * The container's built-in Tailscale, changed live from the admin panel: on/off, sign-in and
 * sign-out, the machine name, routing and SSH options, how the server is published
 * (`tailscale serve` / `funnel`) and tailscaled's own arguments (it is restarted for those).
 * Choices are saved in the database and win over the TS_* variables, which stay the defaults.
 * tailscaled runs only when TS_STATE_DIR is set.
 */
export class TailscaleService {
  #queue: Promise<unknown> = Promise.resolve();
  #login: CliProcess | null = null;
  /** The tailscaled arguments it runs with now. */
  #daemonArgs: readonly string[] | null = null;
  /** Checks that tailscaled still runs, and starts it again when it died (AU-1-54). */
  #watch: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: Deps) {}

  get settings(): ResolvedSettings {
    return resolveSettings(this.deps.env.defaults, this.deps.settings.tailscale);
  }

  /**
   * Whether tailnet visitors reach the server through `tailscale serve` as an HTTP proxy on this
   * machine, which names them in X-Forwarded-For: then 127.0.0.1 is believed. Published as raw
   * TCP it adds nothing, and a header from 127.0.0.1 is the client's own (AU-1-103).
   */
  get forwardsClients(): boolean {
    const { enabled, publish, serve_protocol: protocol } = this.settings;
    return this.deps.env.cli !== null && enabled && publish !== "off" && protocol !== "tcp";
  }

  async view(): Promise<TailscaleView> {
    const { env } = this.deps;
    const base = {
      available: env.cli !== null,
      stateDirSet: env.stateDirSet,
      settings: this.settings,
      defaults: env.defaults,
      overridden: Object.keys(this.deps.settings.tailscale) as (keyof ResolvedSettings)[],
      authKeyInEnv: env.authKey !== undefined,
      loginPending: this.#login !== null,
    };
    if (env.cli === null) return { ...base, status: null, published: null, error: null };
    try {
      const status = await this.#status();
      const published = await this.#serve();
      return { ...base, status, published: published.mode, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ...base, status: null, published: null, error: message };
    }
  }

  /**
   * At start: runs tailscaled (falling back to the TS_* arguments when the saved ones fail),
   * signs in with TS_AUTHKEY when signed out, and applies the saved choices.
   */
  async start(): Promise<void> {
    const { daemon } = this.deps.env;
    if (daemon === null) return;
    await this.#exclusive(async () => {
      const wanted = this.settings.tailscaled_args;
      try {
        await daemon.start(wanted);
        this.#daemonArgs = wanted;
      } catch (error) {
        const fallback = this.deps.env.defaults.tailscaled_args;
        if (same(fallback, wanted)) throw error;
        this.deps.logger.warn(
          { err: error },
          "Tailscale: tailscaled failed with the saved arguments; starting it with the TS_* ones.",
        );
        await daemon.start(fallback);
        this.#daemonArgs = fallback;
      }
      const status = await this.#status();
      const key = this.deps.env.authKey;
      if (this.settings.enabled && LOGGED_OUT.has(status.backendState) && key !== undefined) {
        this.deps.logger.info("Tailscale: signing in with TS_AUTHKEY.");
        await this.#upWithKey(key);
      }
      await this.#apply(this.settings, null);
    });
    this.#watch ??= setInterval(() => {
      void this.#revive();
    }, WATCH_MS);
    this.#watch.unref();
  }

  /** Starts tailscaled again with its arguments when it died since the last look. */
  async #revive(): Promise<void> {
    const { daemon } = this.deps.env;
    const args = this.#daemonArgs;
    if (daemon === null || args === null || daemon.running) return;
    await this.#exclusive(async () => {
      if (daemon.running) return;
      this.deps.logger.warn("Tailscale: tailscaled stopped on its own; starting it again.");
      await daemon.start(args);
      await this.#apply(this.settings, null);
    }).catch((error: unknown) => {
      this.deps.logger.warn({ err: error }, "Tailscale: starting tailscaled again failed.");
    });
  }

  /** Saves and applies; nothing is saved when tailscale refuses the change. */
  async update(patch: TailscaleSettings): Promise<void> {
    await this.#change({ ...this.deps.settings.tailscale, ...patch });
  }

  /** Forgets the panel's choices, so the TS_* defaults apply again. */
  async reset(): Promise<void> {
    await this.#change({});
  }

  /**
   * Signs the machine in: with an auth key at once, or without one by starting an interactive
   * login whose link is returned (and shown in the status until it is used or expires).
   */
  async signIn(authKey: string | null): Promise<string | null> {
    const link = await this.#exclusive(async () => {
      const status = await this.#status();
      if (!LOGGED_OUT.has(status.backendState)) {
        throw new TailscaleError("signed_in", "This machine is signed in; sign out first.");
      }
      if (authKey !== null) {
        this.#stopLogin();
        await this.#upWithKey(authKey);
        await this.#apply(this.settings, null);
        this.deps.logger.info("Tailscale: signed in with an auth key from the UI.");
        return null;
      }
      if (this.#login === null) this.#startLogin();
      return this.#waitForLink();
    });
    await this.deps.announce();
    return link;
  }

  async signOut(): Promise<void> {
    await this.#exclusive(async () => {
      this.#stopLogin();
      await this.#run(["logout"], COMMAND_MS);
      this.deps.logger.info("Tailscale: signed out from the UI.");
    });
    await this.deps.announce();
  }

  async stop(): Promise<void> {
    clearInterval(this.#watch);
    this.#watch = undefined;
    this.#stopLogin();
    await this.deps.env.daemon?.stop();
  }

  async #change(next: TailscaleSettings): Promise<void> {
    await this.#exclusive(async () => {
      const previous = this.settings;
      const wanted = resolveSettings(this.deps.env.defaults, next);
      const problem = combinationProblem(wanted);
      if (problem !== null) throw new TailscaleError("invalid", problem);
      await this.#restartIfNeeded(wanted.tailscaled_args);
      try {
        await this.#apply(wanted, previous);
      } catch (error) {
        // Refused halfway (a name already changed): put the saved settings back (AU-1-103).
        await this.#apply(previous, null).catch((again: unknown) => {
          this.deps.logger.warn({ err: again }, "Tailscale: the previous settings did not apply.");
        });
        throw error;
      }
      await this.deps.settings.setTailscale(next);
      this.deps.logger.info({ fields: Object.keys(next) }, "Tailscale settings changed in the UI.");
    });
    await this.deps.announce();
  }

  /** Restarts tailscaled for new arguments; when they fail, it runs again with the old ones. */
  async #restartIfNeeded(args: readonly string[]): Promise<void> {
    const daemon = this.#daemon();
    // Same arguments and still running: nothing to do. A daemon that died is started again.
    if (same(args, this.#daemonArgs) && daemon.running) return;
    const previous = this.#daemonArgs ?? this.deps.env.defaults.tailscaled_args;
    this.#stopLogin();
    try {
      await daemon.start(args);
      this.#daemonArgs = args;
      this.deps.logger.info("Tailscale: tailscaled restarted with new arguments.");
    } catch (error) {
      await daemon.start(previous).then(
        () => {
          this.#daemonArgs = previous;
        },
        (restoreError: unknown) => {
          this.#daemonArgs = null;
          this.deps.logger.error({ err: restoreError }, "Tailscale: restarting tailscaled failed.");
        },
      );
      const message = error instanceof Error ? error.message : String(error);
      throw new TailscaleError("failed", `${message} It runs with the previous arguments again.`);
    }
  }

  #daemon(): Tailscaled {
    const { daemon } = this.deps.env;
    if (daemon === null || this.deps.env.cli === null) {
      throw new TailscaleError("unavailable", "Tailscale is not set up in this container.");
    }
    return daemon;
  }

  #cli(): TailscaleCli {
    const { cli } = this.deps.env;
    if (cli === null) {
      throw new TailscaleError("unavailable", "Tailscale is not set up in this container.");
    }
    return cli;
  }

  /** One change at a time: two would race on tailscaled's preferences. */
  #exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(work, work);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #run(args: readonly string[], timeoutMs: number): Promise<CliResult> {
    const result = await this.#cli().run(args, timeoutMs);
    if (!result.ok) {
      const said = result.stderr.trim() || result.stdout.trim();
      const message = said.slice(0, 600) || `tailscale ${args[0] ?? ""} failed.`;
      throw new TailscaleError("failed", message);
    }
    return result;
  }

  async #status(): Promise<DaemonStatus> {
    return parseStatus((await this.#run(["status", "--json"], COMMAND_MS)).stdout);
  }

  async #serve(): Promise<ReturnType<typeof parseServe>> {
    return parseServe((await this.#run(["serve", "status", "--json"], COMMAND_MS)).stdout);
  }

  #upArgs(timeout: string): string[] {
    return ["up", "--reset", ...prefArgs(this.settings), `--timeout=${timeout}`];
  }

  /** The key goes through a private file, never the command line other processes can read. */
  async #upWithKey(key: string): Promise<void> {
    const dir = await mkdtemp(path.join(tmpdir(), "op-tailscale-"));
    const file = path.join(dir, "authkey");
    try {
      await writeFile(file, key, { mode: 0o600 });
      await this.#run([...this.#upArgs(UP_TIMEOUT), `--auth-key=file:${file}`], UP_MS);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  #startLogin(): void {
    this.#login = this.#cli().start(this.#upArgs(LOGIN_TIMEOUT), LOGIN_MS, (result) => {
      this.#login = null;
      if (!result.ok) {
        this.deps.logger.warn("Tailscale: the interactive login ended without signing in.");
        void this.deps.announce();
        return;
      }
      this.deps.logger.info("Tailscale: signed in with the login link.");
      this.#exclusive(() => this.#apply(this.settings, null))
        .catch((error: unknown) => {
          this.deps.logger.warn({ err: error }, "Tailscale: publishing after the login failed.");
        })
        .finally(() => void this.deps.announce());
    });
  }

  #stopLogin(): void {
    this.#login?.stop();
    this.#login = null;
  }

  /** tailscaled offers the link a moment after `up` starts; asked a bounded number of times. */
  async #waitForLink(): Promise<string> {
    for (let tries = 0; tries < SETTLE_TRIES; tries += 1) {
      const status = await this.#status();
      if (status.authUrl !== null) return status.authUrl;
      await this.deps.sleep(SETTLE_STEP_MS);
    }
    throw new TailscaleError("failed", "Tailscale gave no login link in time; try again.");
  }

  /** Waits (bounded) until tailscaled reports a machine name other than `previous`. */
  async #renamed(previous: string | null): Promise<void> {
    for (let tries = 0; tries < SETTLE_TRIES; tries += 1) {
      if ((await this.#status()).dnsName !== previous) return;
      await this.deps.sleep(SETTLE_STEP_MS);
    }
  }

  /**
   * Brings tailscaled to the wanted state; a signed-out machine waits for a sign-in. `previous`
   * null (a start or a sign-in) publishes again in any case.
   */
  async #apply(wanted: ResolvedSettings, previous: ResolvedSettings | null): Promise<void> {
    let status = await this.#status();
    if (!wanted.enabled) {
      if (!LOGGED_OUT.has(status.backendState) && status.backendState !== "Stopped") {
        await this.#run(["down"], COMMAND_MS);
      }
      return;
    }
    if (LOGGED_OUT.has(status.backendState)) return;
    // Checked before anything changes, so a refused change leaves the machine as it was.
    if (wanted.publish === "public" && !status.funnelAllowed) throw funnelRefused();
    const renaming = status.hostname?.toLowerCase() !== wanted.hostname;
    if (status.backendState === "Stopped") {
      await this.#run(["up", "--reset", ...prefArgs(wanted), `--timeout=${UP_TIMEOUT}`], UP_MS);
    } else {
      await this.#run(["set", ...prefArgs(wanted)], COMMAND_MS);
    }
    if (renaming) await this.#renamed(status.dnsName);
    status = await this.#status();
    const serveChanged =
      previous === null || SERVE_FIELDS.some((field) => !same(wanted[field], previous[field]));
    await this.#publish(wanted, previous ?? wanted, status, serveChanged);
  }

  /** Re-publishes when the serve options changed or the handlers answer for an old name. */
  async #publish(
    wanted: ResolvedSettings,
    previous: ResolvedSettings,
    status: DaemonStatus,
    changed: boolean,
  ): Promise<void> {
    const current = await this.#serve();
    const stale = current.hosts.some((host) => host !== status.dnsName);
    if (!changed && !stale && current.mode === wanted.publish) return;
    // Checked first: without the attribute `tailscale funnel` waits for it to be granted.
    if (wanted.publish === "public" && !status.funnelAllowed) throw funnelRefused();
    try {
      await this.#serveAs(wanted);
    } catch (error) {
      // Put back what was published, so a refused change does not take the server offline.
      await this.#serveAs(
        current.mode === "off" ? { ...previous, publish: "off" } : previous,
      ).catch((restoreError: unknown) => {
        this.deps.logger.warn({ err: restoreError }, "Tailscale: restoring the publishing failed.");
      });
      throw error;
    }
  }

  async #serveAs(wanted: ResolvedSettings): Promise<void> {
    await this.#run(["serve", "reset"], COMMAND_MS);
    if (wanted.publish === "off") return;
    const local = `127.0.0.1:${String(wanted.serve_port)}`;
    const command = wanted.publish === "public" ? "funnel" : "serve";
    const port = String(wanted.serve_protocol_port);
    if (wanted.serve_protocol === "tcp") {
      await this.#run([command, "--bg", `--tcp=${port}`, `tcp://${local}`], COMMAND_MS);
    } else {
      await this.#run(
        [
          command,
          "--bg",
          `--${wanted.serve_protocol}=${port}`,
          `--set-path=${wanted.serve_path}`,
          `http://${local}`,
        ],
        COMMAND_MS,
      );
    }
    const httpTaken = wanted.serve_protocol !== "https" && wanted.serve_protocol_port === 80;
    if (wanted.serve_http && !httpTaken) {
      await this.#run(
        ["serve", "--bg", "--http=80", `--set-path=${wanted.serve_path}`, `http://${local}`],
        COMMAND_MS,
      );
    }
  }
}
