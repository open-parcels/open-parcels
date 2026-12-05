import { execFile, spawn } from "node:child_process";

/** What one `tailscale` command returned; output is capped by `MAX_OUTPUT`. */
export interface CliResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

/** A long-running `tailscale` command (the interactive login), stopped with `stop`. */
export interface CliProcess {
  stop(): void;
}

/**
 * The `tailscale` command-line client, talking to the container's tailscaled over its local
 * socket. Arguments go as an argv array, never through a shell; secrets never go on the command
 * line (the auth key is passed as `file:<path>`).
 */
export interface TailscaleCli {
  run(args: readonly string[], timeoutMs: number): Promise<CliResult>;
  /** Starts a command that may run for up to `timeoutMs`; `onExit` follows when it ends. */
  start(
    args: readonly string[],
    timeoutMs: number,
    onExit: (result: CliResult) => void,
  ): CliProcess;
}

const MAX_OUTPUT = 1024 * 1024;

/** The real client: `<binary> --socket=<socket> <args>`. */
export function tailscaleCli(binary: string, socket: string): TailscaleCli {
  const argv = (args: readonly string[]): string[] => [`--socket=${socket}`, ...args];
  return {
    run: (args, timeoutMs) =>
      new Promise((resolve) => {
        execFile(
          binary,
          argv(args),
          { timeout: timeoutMs, maxBuffer: MAX_OUTPUT, encoding: "utf8" },
          (error, stdout, stderr) => {
            resolve({ ok: error === null, stdout, stderr: stderr || (error?.message ?? "") });
          },
        );
      }),
    start: (args, timeoutMs, onExit) => {
      const child = spawn(binary, argv(args), { stdio: ["ignore", "ignore", "pipe"] });
      const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
      let stderr = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (stderr.length < MAX_OUTPUT) stderr += chunk;
      });
      child.on("error", (error) => {
        stderr ||= error.message;
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        onExit({ ok: code === 0, stdout: "", stderr });
      });
      return {
        stop: () => {
          clearTimeout(timer);
          child.kill("SIGTERM");
        },
      };
    },
  };
}
