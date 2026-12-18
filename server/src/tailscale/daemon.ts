import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import type { Sleep } from "../clock.js";
import type { TailscaleCli } from "./cli.js";
import { parseStatus } from "./state.js";

/** tailscaled in this container, (re)started by the server. */
export interface Tailscaled {
  /** Starts it with the extra arguments and waits (bounded) until it answers; throws if not. */
  start(extraArgs: readonly string[]): Promise<void>;
  /** Stops it, waiting (bounded) for it to exit. */
  stop(): Promise<void>;
  /** Whether the process started last is still running (false after it died or was stopped). */
  readonly running: boolean;
}

const ANSWER_TRIES = 60;
const STEP_MS = 1000;
const STOP_MS = 10_000;
/** The end of tailscaled's own output, kept to explain a failed start. */
const KEPT_OUTPUT = 2000;

interface Options {
  readonly binDir: string;
  readonly stateDir: string;
  readonly socket: string;
  readonly cli: TailscaleCli;
  readonly sleep: Sleep;
}

/**
 * The real tailscaled: userspace networking (the container runs without root), state in
 * TS_STATE_DIR, its log passed on to the container's stderr. Only created when TS_STATE_DIR is set.
 */
export function tailscaled(options: Options): Tailscaled {
  let child: ChildProcess | null = null;
  let exited: Promise<void> = Promise.resolve();
  let output = "";

  const answers = async (): Promise<boolean> => {
    const result = await options.cli.run(["status", "--json"], 5000);
    try {
      // NoState: it answers, but has not read its saved state yet.
      return parseStatus(result.stdout).backendState !== "NoState";
    } catch {
      // Not JSON yet: tailscaled is still starting.
      return false;
    }
  };

  const stop = async (): Promise<void> => {
    const running = child;
    if (running === null) return;
    child = null;
    running.kill("SIGTERM");
    const killer = setTimeout(() => running.kill("SIGKILL"), STOP_MS);
    await exited;
    clearTimeout(killer);
  };

  return {
    stop,
    get running() {
      return child !== null;
    },
    start: async (extraArgs) => {
      await stop();
      output = "";
      const started = spawn(
        path.join(options.binDir, "tailscaled"),
        [
          "--tun=userspace-networking",
          `--statedir=${options.stateDir}`,
          `--socket=${options.socket}`,
          "--no-logs-no-support",
          ...extraArgs,
        ],
        { stdio: ["ignore", "inherit", "pipe"] },
      );
      child = started;
      const state = { running: true };
      exited = new Promise((resolve) => {
        started.on("close", () => {
          state.running = false;
          if (child === started) child = null;
          resolve();
        });
      });
      started.on("error", (error) => {
        output += error.message;
      });
      started.stderr.on("data", (chunk: Buffer) => {
        process.stderr.write(chunk);
        output = (output + chunk.toString("utf8")).slice(-KEPT_OUTPUT);
      });
      // tailscaled offers no readiness signal: its socket is asked, bounded, giving up at
      // once when it exited.
      for (let tries = 0; tries < ANSWER_TRIES; tries += 1) {
        if (!state.running) break;
        if (await answers()) return;
        await options.sleep(STEP_MS);
      }
      await stop();
      const said = output.trim().split("\n").slice(-3).join(" ").trim();
      throw new Error(`tailscaled did not start${said === "" ? "." : `: ${said}`}`);
    },
  };
}
