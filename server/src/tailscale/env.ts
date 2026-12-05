import path from "node:path";
import { realSleep, type Sleep } from "../clock.js";
import { tailscaleCli } from "./cli.js";
import { tailscaled } from "./daemon.js";
import type { TailscaleEnv } from "./service.js";
import {
  splitList,
  tailscaleSettingsSchema,
  type ResolvedSettings,
  type TailscaleSettings,
} from "./state.js";

/** The socket the server's tailscaled listens on; only this container's processes reach it. */
const SOCKET = "/tmp/tailscaled.sock";

const flag = (value: string | undefined): boolean | undefined =>
  value === undefined || value.trim() === "" ? undefined : /^(1|true|yes|on)$/i.test(value.trim());
const text = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === "" ? undefined : value.trim();
const number = (value: string | undefined): number | undefined =>
  text(value) === undefined ? undefined : Number(value);

/** The TS_* variables as panel settings; each one unset falls back to the built-in default. */
function envDefaults(env: NodeJS.ProcessEnv, serverPort: number): ResolvedSettings {
  const given: Record<keyof TailscaleSettings, unknown> = {
    enabled: undefined,
    hostname: text(env["TS_HOSTNAME"]),
    publish: undefined,
    serve_port: number(env["TS_SERVE_PORT"]),
    serve_protocol: text(env["TS_SERVE_PROTOCOL"]),
    serve_protocol_port: number(env["TS_SERVE_PROTOCOL_PORT"]),
    serve_path: text(env["TS_SERVE_PATH"]),
    serve_http: flag(env["TS_SERVE_HTTP"]),
    ssh: flag(env["TS_SSH"]),
    accept_routes: flag(env["TS_ACCEPT_ROUTES"]),
    advertise_routes: text(env["TS_ROUTES"]) && splitList(env["TS_ROUTES"], /[\s,]+/),
    exit_node: text(env["TS_EXIT_NODE"]),
    advertise_exit_node: flag(env["TS_ADVERTISE_EXIT_NODE"]),
    extra_args: text(env["TS_EXTRA_ARGS"]) && splitList(env["TS_EXTRA_ARGS"], /\s+/),
    tailscaled_args:
      text(env["TS_TAILSCALED_EXTRA_ARGS"]) && splitList(env["TS_TAILSCALED_EXTRA_ARGS"], /\s+/),
  };
  const parsed = tailscaleSettingsSchema.safeParse(given);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `TS_* ${issue.path.join(".")}: ${issue.message}`,
    );
    throw new Error(`Invalid Tailscale configuration: ${problems.join("; ")}`);
  }
  return {
    enabled: true,
    hostname: "open-parcels",
    publish: "tailnet",
    serve_port: serverPort,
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
    ...Object.fromEntries(Object.entries(parsed.data).filter(([, value]) => value !== undefined)),
  };
}

/**
 * Reads the TS_* variables. The entrypoint downloads tailscale when TS_STATE_DIR is set and names
 * its folder in OPENPARCELS_TAILSCALE_DIR; only then does the server run tailscaled. Throws on an
 * invalid TS_* value, like any other invalid configuration.
 */
export function tailscaleEnv(
  env: NodeJS.ProcessEnv,
  serverPort: number,
  sleep: Sleep = realSleep,
): TailscaleEnv {
  const stateDir = text(env["TS_STATE_DIR"]);
  const binDir = text(env["OPENPARCELS_TAILSCALE_DIR"]);
  const defaults = envDefaults(env, serverPort);
  const authKey = text(env["TS_AUTHKEY"]);
  if (stateDir === undefined || binDir === undefined) {
    return { cli: null, daemon: null, stateDirSet: stateDir !== undefined, defaults, authKey };
  }
  const cli = tailscaleCli(path.join(binDir, "tailscale"), SOCKET);
  return {
    cli,
    daemon: tailscaled({ binDir, stateDir, socket: SOCKET, cli, sleep }),
    stateDirSet: true,
    defaults,
    authKey,
  };
}
