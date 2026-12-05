import { isIP } from "node:net";
import { z } from "zod";

/** How the server is published on the tailnet: not at all, to the tailnet, or to the internet. */
export const PUBLISH_MODES = ["off", "tailnet", "public"] as const;
export type PublishMode = (typeof PUBLISH_MODES)[number];

/** What the tailnet name answers with: TLS-terminated HTTPS, plain HTTP, or raw TCP. */
export const SERVE_PROTOCOLS = ["https", "http", "tcp"] as const;

/** The only ports Tailscale Funnel accepts. */
const FUNNEL_PORTS = [443, 8443, 10000] as const;

const peerSchema = z.object({
  HostName: z.string().default(""),
  DNSName: z.string().default(""),
  TailscaleIPs: z.array(z.string()).nullable().default([]),
  Online: z.boolean().default(false),
  ExitNode: z.boolean().default(false),
  ExitNodeOption: z.boolean().default(false),
});

/** The parts of `tailscale status --json` the panel shows. */
const statusSchema = z.object({
  BackendState: z.string(),
  AuthURL: z.string().default(""),
  Self: peerSchema
    .extend({ CapMap: z.record(z.string(), z.unknown()).nullable().default(null) })
    .nullable()
    .default(null),
  CurrentTailnet: z.object({ Name: z.string() }).nullable().default(null),
  Health: z.array(z.string()).nullable().default([]),
  Peer: z.record(z.string(), peerSchema).nullable().default(null),
});

/** A machine in the tailnet that offers itself as an exit node. */
interface ExitNodeOffer {
  /** Its Tailscale IPv4 address (what `--exit-node` is given). */
  readonly ip: string;
  readonly name: string;
  readonly online: boolean;
  /** This machine uses it right now. */
  readonly active: boolean;
}

export interface DaemonStatus {
  /** tailscaled's backend state: `Running`, `Stopped`, `NeedsLogin`, `Starting`, … */
  readonly backendState: string;
  /** The login link while an interactive login waits; null otherwise. */
  readonly authUrl: string | null;
  readonly hostname: string | null;
  /** The machine's full name, without the trailing dot; null before the first login. */
  readonly dnsName: string | null;
  readonly ips: readonly string[];
  readonly online: boolean;
  readonly tailnet: string | null;
  /** The tailnet's policy grants this machine the `funnel` attribute. */
  readonly funnelAllowed: boolean;
  readonly health: readonly string[];
  readonly exitNodes: readonly ExitNodeOffer[];
}

const withoutDot = (name: string): string => name.replace(/\.$/, "");

/** Parses `tailscale status --json`; throws when it is not the expected shape. */
export function parseStatus(json: string): DaemonStatus {
  const raw = statusSchema.parse(JSON.parse(json));
  const self = raw.Self;
  const dnsName = withoutDot(self?.DNSName ?? "");
  const exitNodes = Object.values(raw.Peer ?? {})
    .filter((peer) => peer.ExitNodeOption)
    .flatMap((peer) => {
      const ip = (peer.TailscaleIPs ?? []).find((address) => isIP(address) === 4);
      if (ip === undefined) return [];
      const name = withoutDot(peer.DNSName).split(".")[0] ?? "";
      return [
        {
          ip,
          name: name === "" ? peer.HostName : name,
          online: peer.Online,
          active: peer.ExitNode,
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    backendState: raw.BackendState,
    authUrl: raw.AuthURL === "" ? null : raw.AuthURL,
    hostname: self === null || self.HostName === "" ? null : self.HostName,
    dnsName: dnsName === "" ? null : dnsName,
    ips: self?.TailscaleIPs ?? [],
    online: self?.Online ?? false,
    tailnet: raw.CurrentTailnet?.Name ?? null,
    funnelAllowed: self?.CapMap !== null && self?.CapMap !== undefined && "funnel" in self.CapMap,
    health: raw.Health ?? [],
    exitNodes,
  };
}

const serveSchema = z.object({
  TCP: z.record(z.string(), z.unknown()).nullable().optional(),
  Web: z.record(z.string(), z.unknown()).nullable().optional(),
  AllowFunnel: z.record(z.string(), z.boolean()).nullable().optional(),
});

export interface ServeState {
  readonly mode: PublishMode;
  /** The machine names the web handlers answer for (`<name>:<port>` keys, name only). */
  readonly hosts: readonly string[];
}

/** What `tailscale serve status --json` says is published. */
export function parseServe(json: string): ServeState {
  const trimmed = json.trim();
  if (trimmed === "") return { mode: "off", hosts: [] };
  const raw = serveSchema.parse(JSON.parse(trimmed));
  const hosts = [...new Set(Object.keys(raw.Web ?? {}).map((key) => key.replace(/:\d+$/, "")))];
  if (Object.values(raw.AllowFunnel ?? {}).some(Boolean)) return { mode: "public", hosts };
  return { mode: Object.keys(raw.TCP ?? {}).length > 0 ? "tailnet" : "off", hosts };
}

/** A tailnet machine name: one DNS label. */
const hostnameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, "Use letters, digits and dashes (1–63).");

/** An IPv4 or IPv6 network in CIDR notation, such as `192.168.1.0/24`. */
export function isCidr(value: string): boolean {
  const [address = "", prefix, ...rest] = value.split("/");
  if (prefix === undefined || rest.length > 0 || !/^\d{1,3}$/.test(prefix)) return false;
  const family = isIP(address);
  return family !== 0 && Number(prefix) <= (family === 4 ? 32 : 128);
}

const portSchema = z.number().int().min(1).max(65535);

/** Flags the panel sets itself or that would break the server's control of tailscale. */
const UP_FLAGS_REFUSED: Readonly<Record<string, string>> = {
  "--auth-key": "sign in from the panel; a key on the command line could be read by others",
  "--authkey": "sign in from the panel; a key on the command line could be read by others",
  "--socket": "the server talks to tailscaled over its own socket",
  "--reset": "the server sets every option itself",
  "--force-reauth": "use Sign out and Sign in",
  "--qr": "the panel shows the login link",
  "--qr-format": "the panel shows the login link",
  "--json": "the server reads tailscale's output itself",
  "--timeout": "the server bounds every command itself",
  "--hostname": "set by the panel's machine name",
  "--ssh": "set by the panel's Tailscale SSH switch",
  "--accept-routes": "set by the panel's accept routes switch",
  "--advertise-routes": "set by the panel's subnet routes",
  "--exit-node": "set by the panel's exit node",
  "--advertise-exit-node": "set by the panel's exit node switch",
  "--accept-dns": "kept off: the container's DNS is Docker's",
};

const TAILSCALED_FLAGS_REFUSED: Readonly<Record<string, string>> = {
  "--socket": "the server talks to tailscaled over its own socket",
  "--statedir": "set by TS_STATE_DIR",
  "--state": "set by TS_STATE_DIR",
  "--tun": "this container runs without root, so only userspace networking works",
  "--no-logs-no-support": "always set",
  "--cleanup": "it would stop tailscaled at once",
};

/** Why an extra argument is refused, or null when it is accepted. */
function refusal(token: string, refused: Readonly<Record<string, string>>): string | null {
  if (!/^--[a-z0-9][a-z0-9-]*(=.*)?$/i.test(token)) {
    return `${token}: write each option as --name or --name=value.`;
  }
  const flag = token.split("=", 1)[0] ?? token;
  const reason = refused[flag.toLowerCase()];
  return reason === undefined ? null : `${flag} is not allowed: ${reason}.`;
}

const extraArgs = (refused: Readonly<Record<string, string>>) =>
  z
    .array(z.string().trim().min(1).max(500))
    .max(30)
    .superRefine((tokens, ctx) => {
      for (const token of tokens) {
        const reason = refusal(token, refused);
        if (reason !== null) ctx.addIssue({ code: "custom", message: reason });
      }
    });

/** The panel's choices; a missing field falls back to the container's TS_* default. */
export const tailscaleSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  hostname: hostnameSchema.optional(),
  publish: z.enum(PUBLISH_MODES).optional(),
  serve_port: portSchema.optional(),
  serve_protocol: z.enum(SERVE_PROTOCOLS).optional(),
  serve_protocol_port: portSchema.optional(),
  serve_path: z
    .string()
    .trim()
    .regex(/^\/[A-Za-z0-9._~/-]*$/, "Start with / and use letters, digits and . _ ~ - /.")
    .max(200)
    .optional(),
  serve_http: z.boolean().optional(),
  ssh: z.boolean().optional(),
  accept_routes: z.boolean().optional(),
  advertise_routes: z
    .array(z.string().trim().refine(isCidr, "Not a network in CIDR notation (192.168.1.0/24)."))
    .max(64)
    .optional(),
  exit_node: z
    .string()
    .trim()
    .refine((value) => value === "" || isIP(value) !== 0, "Choose an exit node by its address.")
    .optional(),
  advertise_exit_node: z.boolean().optional(),
  extra_args: extraArgs(UP_FLAGS_REFUSED).optional(),
  tailscaled_args: extraArgs(TAILSCALED_FLAGS_REFUSED).optional(),
});
export type TailscaleSettings = z.infer<typeof tailscaleSettingsSchema>;
/** Every field set: the panel's values over the TS_* defaults. */
export type ResolvedSettings = {
  readonly [K in keyof TailscaleSettings]-?: Exclude<TailscaleSettings[K], undefined>;
};

/** The saved values over the defaults; a field saved as undefined keeps its default. */
export function resolveSettings(
  defaults: ResolvedSettings,
  saved: TailscaleSettings,
): ResolvedSettings {
  const given = Object.fromEntries(
    Object.entries(saved).filter(([, value]) => value !== undefined),
  );
  // Every entry left came through `tailscaleSettingsSchema`, field by field.
  return { ...defaults, ...(given as Partial<ResolvedSettings>) };
}

export type SettingsProblem = string;

/** Rules across fields (Funnel's protocols and ports); null when the combination is fine. */
export function combinationProblem(settings: ResolvedSettings): SettingsProblem | null {
  if (settings.publish !== "public") return null;
  if (settings.serve_protocol === "http") {
    return "Public (Funnel) needs HTTPS or TCP: Funnel does not publish plain HTTP.";
  }
  if (!(FUNNEL_PORTS as readonly number[]).includes(settings.serve_protocol_port)) {
    return `Public (Funnel) only works on port ${FUNNEL_PORTS.join(", ")}.`;
  }
  return null;
}

/** Splits a TS_* list variable (space or comma separated) into its parts. */
export function splitList(value: string | undefined, separator: RegExp): string[] {
  return (value ?? "")
    .split(separator)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}
