import { z } from "zod";
import type { Services } from "../../services.js";
import {
  PUBLISH_MODES,
  SERVE_PROTOCOLS,
  tailscaleSettingsSchema,
  type DaemonStatus,
} from "../../tailscale/state.js";
import { TailscaleError, type TailscaleView } from "../../tailscale/service.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { ApiError, errorBodySchema } from "../errors.js";

const resolvedSchema = z.object({
  enabled: z.boolean().describe("Tailscale is up (false: `tailscale down`, still signed in)."),
  hostname: z.string().describe("The machine name in the tailnet."),
  publish: z
    .enum(PUBLISH_MODES)
    .describe(
      "off: not published; tailnet: `tailscale serve`; public: `tailscale funnel`, the whole internet.",
    ),
  serve_port: z.number().int().describe("The local port published (the server's own by default)."),
  serve_protocol: z.enum(SERVE_PROTOCOLS),
  serve_protocol_port: z.number().int().describe("The tailnet port; Funnel: 443, 8443 or 10000."),
  serve_path: z.string().describe("The path the server is mounted at (https and http only)."),
  serve_http: z.boolean().describe("Also publish on http, port 80 (to the tailnet only)."),
  ssh: z.boolean().describe("Tailscale SSH into the container, as its unprivileged user."),
  accept_routes: z.boolean(),
  advertise_routes: z.array(z.string()).describe("Subnet routes offered, in CIDR notation."),
  exit_node: z.string().describe("The exit node used, by its Tailscale IP; empty: none."),
  advertise_exit_node: z.boolean(),
  extra_args: z.array(z.string()).describe("Further options for `tailscale up` and `set`."),
  tailscaled_args: z
    .array(z.string())
    .describe("Further options for tailscaled; changing them restarts it."),
});

const statusSchema = z.object({
  backend_state: z.string().describe("tailscaled's state: Running, Stopped, NeedsLogin, …"),
  auth_url: z.string().nullable().describe("The login link while an interactive login waits."),
  hostname: z.string().nullable(),
  dns_name: z
    .string()
    .nullable()
    .describe("The full machine name, e.g. `parcels.tail1234.ts.net`."),
  ips: z.array(z.string()),
  online: z.boolean(),
  tailnet: z.string().nullable(),
  funnel_allowed: z.boolean().describe('The tailnet policy grants this machine "funnel".'),
  health: z.array(z.string()).describe("tailscaled's own warnings, in English."),
  exit_nodes: z.array(
    z.object({ ip: z.string(), name: z.string(), online: z.boolean(), active: z.boolean() }),
  ),
});

const viewSchema = z.object({
  available: z.boolean().describe("tailscale is installed and the server runs tailscaled."),
  state_dir_set: z.boolean().describe("TS_STATE_DIR is set (false: Tailscale is switched off)."),
  settings: resolvedSchema.describe("What applies: the panel's values over the TS_* defaults."),
  defaults: resolvedSchema.describe("The container's TS_* values (or built-in defaults)."),
  overridden: z.array(z.string()).describe("Fields saved in the panel."),
  auth_key_in_env: z.boolean().describe("TS_AUTHKEY is set; the key itself is never returned."),
  status: statusSchema.nullable(),
  published: z.enum(PUBLISH_MODES).nullable().describe("What tailscaled publishes right now."),
  login_pending: z.boolean(),
  error: z.string().nullable().describe("Why tailscaled could not be asked."),
});

function statusBody(status: DaemonStatus): z.infer<typeof statusSchema> {
  return {
    backend_state: status.backendState,
    auth_url: status.authUrl,
    hostname: status.hostname,
    dns_name: status.dnsName,
    ips: [...status.ips],
    online: status.online,
    tailnet: status.tailnet,
    funnel_allowed: status.funnelAllowed,
    health: [...status.health],
    exit_nodes: status.exitNodes.map((node) => ({ ...node })),
  };
}

function viewBody(view: TailscaleView): z.infer<typeof viewSchema> {
  return {
    available: view.available,
    state_dir_set: view.stateDirSet,
    settings: view.settings,
    defaults: view.defaults,
    overridden: [...view.overridden],
    auth_key_in_env: view.authKeyInEnv,
    status: view.status === null ? null : statusBody(view.status),
    published: view.published,
    login_pending: view.loginPending,
    error: view.error,
  };
}

const STATUS_CODES = { unavailable: 409, signed_in: 409, invalid: 400, failed: 502 } as const;

/** Runs a change; tailscale's own refusal becomes `tailscale_<reason>` with its words. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TailscaleError) {
      throw new ApiError(STATUS_CODES[error.reason], `tailscale_${error.reason}`, error.message, {
        detail: error.message,
      });
    }
    throw error;
  }
}

const errors = { 400: errorBodySchema, 409: errorBodySchema, 502: errorBodySchema };

/** The container's built-in Tailscale; admin only (a write token cannot reach it). */
export function registerTailscaleRoutes(app: TypedApp, services: Services): void {
  const admin = requireScope("admin");
  const view = async () => viewBody(await services.tailscale.view());

  app.get(
    "/api/v1/tailscale",
    {
      preHandler: admin,
      schema: {
        tags: ["tailscale"],
        summary: "The built-in Tailscale: its settings, their defaults and the live status.",
        response: { 200: viewSchema },
      },
    },
    view,
  );

  app.patch(
    "/api/v1/tailscale",
    {
      preHandler: admin,
      schema: {
        tags: ["tailscale"],
        summary:
          "Change Tailscale settings and apply them at once; saved values win over TS_* variables. Nothing is saved when tailscale refuses.",
        body: tailscaleSettingsSchema,
        response: { 200: viewSchema, ...errors },
      },
    },
    async (request) => {
      await guarded(() => services.tailscale.update(request.body));
      return view();
    },
  );

  app.delete(
    "/api/v1/tailscale/settings",
    {
      preHandler: admin,
      schema: {
        tags: ["tailscale"],
        summary: "Forget the saved Tailscale settings, so the TS_* variables apply again.",
        response: { 200: viewSchema, ...errors },
      },
    },
    async () => {
      await guarded(() => services.tailscale.reset());
      return view();
    },
  );

  app.post(
    "/api/v1/tailscale/sign-in",
    {
      preHandler: admin,
      schema: {
        tags: ["tailscale"],
        summary:
          "Sign the machine in: with an auth key (never stored or returned), or without one for a login link.",
        body: z.object({ auth_key: z.string().trim().min(10).max(500).nullable() }),
        response: {
          200: z.object({
            login_url: z
              .string()
              .nullable()
              .describe("Open it to sign in; null when the auth key signed in."),
          }),
          ...errors,
        },
      },
    },
    async (request) => ({
      login_url: await guarded(() => services.tailscale.signIn(request.body.auth_key)),
    }),
  );

  app.post(
    "/api/v1/tailscale/sign-out",
    {
      preHandler: admin,
      schema: {
        tags: ["tailscale"],
        summary: "Sign the machine out of the tailnet.",
        response: { 200: viewSchema, ...errors },
      },
    },
    async () => {
      await guarded(() => services.tailscale.signOut());
      return view();
    },
  );
}
