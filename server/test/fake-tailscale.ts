import { readFileSync } from "node:fs";
import type { CliResult, TailscaleCli } from "../src/tailscale/cli.js";
import type { Tailscaled } from "../src/tailscale/daemon.js";
import type { TailscaleEnv } from "../src/tailscale/service.js";
import type { ResolvedSettings } from "../src/tailscale/state.js";

/* A made-up tailnet: names, addresses and links here are invented. */

const TAILNET = "example.ts.net";

/**
 * tailscaled and its client, in memory: records every command and answers like the real ones do
 * for the commands the server uses.
 */
export class FakeTailscale {
  readonly commands: string[][] = [];
  readonly daemonStarts: string[][] = [];
  backend = "Running";
  hostname = "open-parcels";
  funnelAllowed = true;
  /** `tailscale serve` handlers, by "<port>": "https" | "http" | "tcp" | "funnel". */
  serve = new Map<string, string>();
  /** Auth keys read through `--auth-key=file:`, to prove the key never went on the command line. */
  readonly keysRead: string[] = [];
  /** tailscaled refuses to start with this argument. */
  badDaemonArg: string | null = null;
  /** The command that fails next, with this message. */
  failNext: { readonly command: string; readonly message: string } | null = null;

  get dnsName(): string {
    return `${this.hostname}.${TAILNET}`;
  }

  readonly cli: TailscaleCli = {
    run: (args) => Promise.resolve(this.#run([...args])),
    start: (args, _timeoutMs, onExit) => {
      this.commands.push([...args]);
      this.authUrl = "https://login.example.com/a/made-up";
      this.finishLogin = () => {
        this.authUrl = "";
        this.backend = "Running";
        onExit({ ok: true, stdout: "", stderr: "" });
      };
      return { stop: () => undefined };
    },
  };

  authUrl = "";
  finishLogin: (() => void) | null = null;

  /** Whether the fake tailscaled runs; a test sets it false to play a crash. */
  daemonRunning = false;

  readonly daemon: Tailscaled = ((fake: FakeTailscale): Tailscaled => ({
    start: (args) => {
      fake.daemonStarts.push([...args]);
      if (fake.badDaemonArg !== null && args.includes(fake.badDaemonArg)) {
        fake.daemonRunning = false;
        return Promise.reject(new Error("tailscaled did not start: flag provided but not defined"));
      }
      fake.daemonRunning = true;
      return Promise.resolve();
    },
    stop: () => {
      fake.daemonRunning = false;
      return Promise.resolve();
    },
    get running() {
      return fake.daemonRunning;
    },
  }))(this);

  env(defaults: Partial<ResolvedSettings> = {}, authKey?: string): TailscaleEnv {
    return {
      cli: this.cli,
      daemon: this.daemon,
      stateDirSet: true,
      defaults: {
        enabled: true,
        hostname: "open-parcels",
        publish: "tailnet",
        serve_port: 3000,
        serve_protocol: "https",
        serve_protocol_port: 443,
        serve_path: "/",
        serve_http: true,
        ssh: false,
        accept_routes: false,
        advertise_routes: [],
        exit_node: "",
        advertise_exit_node: false,
        extra_args: [],
        tailscaled_args: [],
        ...defaults,
      },
      authKey,
    };
  }

  #status(): string {
    const signedIn = this.backend !== "NeedsLogin";
    return JSON.stringify({
      BackendState: this.backend,
      AuthURL: this.authUrl,
      Self: signedIn
        ? {
            HostName: this.hostname,
            DNSName: `${this.dnsName}.`,
            TailscaleIPs: ["100.64.0.10"],
            Online: this.backend === "Running",
            CapMap: this.funnelAllowed ? { funnel: null } : {},
          }
        : null,
      CurrentTailnet: signedIn ? { Name: "made-up@example.com" } : null,
      Health: [],
      Peer: {
        a: {
          HostName: "exit-box",
          DNSName: `exit-box.${TAILNET}.`,
          TailscaleIPs: ["100.64.0.20", "fd7a::20"],
          Online: true,
          ExitNodeOption: true,
          ExitNode: false,
        },
      },
    });
  }

  #serveJson(): string {
    if (this.serve.size === 0) return "{}";
    const tcp: Record<string, unknown> = {};
    const web: Record<string, unknown> = {};
    const funnel: Record<string, boolean> = {};
    for (const [port, kind] of this.serve) {
      tcp[port] = kind === "http" ? { HTTP: true } : { HTTPS: true };
      web[`${this.dnsName}:${port}`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } };
      if (kind === "funnel") funnel[`${this.dnsName}:${port}`] = true;
    }
    return JSON.stringify({ TCP: tcp, Web: web, AllowFunnel: funnel });
  }

  #run(args: string[]): CliResult {
    this.commands.push(args);
    const [command = "", sub] = args;
    if (this.failNext !== null && command === this.failNext.command) {
      const { message } = this.failNext;
      this.failNext = null;
      return { ok: false, stdout: "", stderr: message };
    }
    const ok = (stdout = ""): CliResult => ({ ok: true, stdout, stderr: "" });
    const option = (name: string): string | undefined =>
      args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
    switch (command) {
      case "status":
        return ok(this.#status());
      case "serve":
      case "funnel":
        if (sub === "status") return ok(this.#serveJson());
        if (sub === "reset") {
          this.serve.clear();
          return ok();
        }
        for (const kind of ["https", "http", "tcp"]) {
          const port = option(kind);
          if (port !== undefined) this.serve.set(port, command === "funnel" ? "funnel" : kind);
        }
        return ok();
      case "set":
      case "up": {
        const key = option("auth-key");
        if (key !== undefined) {
          this.keysRead.push(readFileSync(key.replace(/^file:/, ""), "utf8"));
        }
        this.hostname = option("hostname") ?? this.hostname;
        if (command === "up") this.backend = "Running";
        return ok();
      }
      case "down":
        this.backend = "Stopped";
        return ok();
      case "logout":
        this.backend = "NeedsLogin";
        this.serve.clear();
        return ok();
      default:
        return { ok: false, stdout: "", stderr: `unknown command ${command}` };
    }
  }
}
