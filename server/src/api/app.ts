import { BlockList, isIPv6 } from "node:net";
import { VERSION } from "../version.js";
import cookie from "@fastify/cookie";
import swagger from "@fastify/swagger";
import Fastify, {
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import type { TrustProxy } from "../config.js";
import type { Services } from "../services.js";
import { scalarBundlePath } from "../scalar-bundle.js";
import { registerAuth } from "./auth-plugin.js";
import { registerDocsPage } from "./docs-page.js";
import { accountNames, registerAccountMasking } from "./privacy.js";
import { registerCors } from "./cors.js";
import { ApiError, routeNotFound, type ErrorBody } from "./errors.js";
import { registerCalendarRoutes } from "./routes/calendar.js";
import { registerDiagnosticsRoutes } from "./routes/diagnostics.js";
import { registerEventRoutes } from "./routes/events.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerImageRoutes } from "./routes/images.js";
import { registerTileRoutes } from "./routes/tiles.js";
import { registerOrderRoutes } from "./routes/orders.js";
import { registerReturnRoutes } from "./routes/returns.js";
import { registerLookupRoutes } from "./routes/lookups.js";
import { registerParcelCheckRoute, registerSourceAskRoute } from "./routes/parcel-check.js";
import { registerParcelRoutes } from "./routes/parcels.js";
import { registerPushRoutes } from "./routes/push.js";
import { registerSessionRoutes } from "./routes/session.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerSignInRoutes } from "./routes/sign-in.js";
import { registerDataRoutes } from "./routes/data.js";
import { registerConnectionDataRoutes } from "./routes/connection-data.js";
import { registerConnectionRoutes } from "./routes/connections.js";
import { registerConsumerRoutes } from "./routes/consumers.js";
import { registerJobRoutes } from "./routes/jobs.js";
import { registerSyncRoutes } from "./routes/sync.js";
import { registerInstallRoutes } from "./routes/installs.js";
import { registerThemeRoutes } from "./routes/themes.js";
import { registerTailscaleRoutes } from "./routes/tailscale.js";
import { registerTokenRoutes } from "./routes/tokens.js";
import { registerWebUi } from "./web-ui.js";

export type App = FastifyInstance;
export type TypedApp = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  ZodTypeProvider
>;

export interface BuildAppOptions {
  /** Set on the Home Assistant ingress listener only. */
  readonly trustedIngressAddress?: string;
  /** Folder with the built web UI; unset or missing serves the API only. */
  readonly webDir?: string;
}

function handleError(error: FastifyError, services: Services): { status: number; body: ErrorBody } {
  if (error instanceof ApiError) {
    return {
      status: error.statusCode,
      body: { error: error.code, message: error.message, params: error.params },
    };
  }
  if (hasZodFastifySchemaValidationErrors(error)) {
    const detail = error.validation
      .map((issue) => `${issue.instancePath || "/"} ${issue.message ?? ""}`.trim())
      .join("; ");
    return invalidRequest(400, detail);
  }
  const status = error.statusCode ?? 500;
  if (status < 500) {
    // Fastify's own refusals (body too large, unknown content type, bad JSON).
    return invalidRequest(status, error.message);
  }
  services.logger.error({ err: error }, "Request failed.");
  return {
    status: 500,
    body: { error: "internal", message: "Something went wrong on the server.", params: {} },
  };
}

function invalidRequest(status: number, detail: string): { status: number; body: ErrorBody } {
  return {
    status,
    body: {
      error: "invalid_request",
      message: `The request is invalid: ${detail}.`,
      params: { detail },
    },
  };
}

/**
 * Body-less calls (sync, delete, sign-out) arrive from many HTTP clients with a stray
 * Content-Type: aiohttp sends `application/octet-stream`, others `application/json` with no body.
 * An empty body is accepted whatever its type; a non-empty body of an unknown type is still a 415.
 */
function acceptEmptyBodies(app: FastifyInstance): void {
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (_request, body: string, done) => {
      if (body.trim() === "") {
        done(null, undefined);
        return;
      }
      try {
        done(null, JSON.parse(body) as unknown);
      } catch {
        const error = new Error("The request body is not valid JSON.") as FastifyError;
        Object.assign(error, { statusCode: 400, code: "FST_ERR_CTP_INVALID_JSON_BODY" });
        done(error, undefined);
      }
    },
  );
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body: Buffer, done) => {
    if (body.length === 0) {
      done(null, undefined);
      return;
    }
    const error = new Error("Unsupported Media Type.") as FastifyError;
    Object.assign(error, { statusCode: 415, code: "FST_ERR_CTP_INVALID_MEDIA_TYPE" });
    done(error, undefined);
  });
}

/**
 * Which proxies' X-Forwarded-For is believed: those of `OPENPARCELS_TRUST_PROXY`, plus this
 * machine while the built-in Tailscale proxies tailnet visitors over HTTP (`forwardsClients`).
 */
function trustProxySetting(
  value: TrustProxy,
  forwardsClients: () => boolean,
): (address: string) => boolean {
  const trusted = new BlockList();
  for (const entry of value === false ? [] : value) {
    const [address = "", bits] = entry.split("/");
    const type = isIPv6(address) ? "ipv6" : "ipv4";
    if (bits === undefined) trusted.addAddress(address, type);
    else trusted.addSubnet(address, Number(bits), type);
  }
  return (raw) => {
    const address = raw.startsWith("::ffff:") ? raw.slice("::ffff:".length) : raw;
    const type = isIPv6(address) ? "ipv6" : "ipv4";
    return trusted.check(address, type) || (address === "127.0.0.1" && forwardsClients());
  };
}

export async function buildApp(services: Services, options: BuildAppOptions = {}): Promise<App> {
  // Typed with the base logger interface so every hook and provider uses Fastify's default types.
  // Without the explicit arguments TypeScript infers pino's narrower Logger from `loggerInstance`,
  // which then fails to match every default-typed hook and provider.
  const app = Fastify<
    RawServerDefault,
    RawRequestDefaultExpression,
    RawReplyDefaultExpression,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-arguments -- explicit to stop inference from loggerInstance (see above)
    FastifyBaseLogger
  >({
    loggerInstance: services.logger,
    // The ingress listener only ever talks to Home Assistant directly and trusts no proxy.
    trustProxy:
      options.trustedIngressAddress === undefined
        ? trustProxySetting(services.config.trustProxy, () => services.tailscale.forwardsClients)
        : false,
    bodyLimit: 1024 * 1024,
    // Image-proxy paths carry the (encoded) picture address; shops such as Amazon use long ones.
    routerOptions: { maxParamLength: 2048 },
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  acceptEmptyBodies(app);
  // Every answer, JSON, feeds and static assets included, keeps its declared type (OP-005).
  app.addHook("onSend", (_request, reply, payload, done) => {
    void reply.header("x-content-type-options", "nosniff");
    done(null, payload);
  });
  app.setErrorHandler((error: FastifyError, _request, reply) => {
    const { status, body } = handleError(error, services);
    return reply.code(status).send(body);
  });

  await app.register(cookie);
  await app.register(swagger, {
    openapi: {
      info: {
        title: "open-parcels",
        description:
          "Self-hosted parcel and order tracking. API version 1: every path starts with /api/v1. " +
          "`info.version` is the server release this document belongs to; each release publishes " +
          "its document, and clients are generated from a released one.",
        version: VERSION,
      },
      components: {
        securitySchemes: {
          bearer: { type: "http", scheme: "bearer" },
          session: { type: "apiKey", in: "cookie", name: "op_session" },
        },
      },
      security: [{ bearer: [] }, { session: [] }],
    },
    transform: jsonSchemaTransform,
  });
  registerCors(app, services.config);
  registerAuth(app, {
    store: services.auth,
    logins: services.logins,
    access: services.access,
    trustedIngressAddress: options.trustedIngressAddress,
  });
  registerAccountMasking(app, accountNames(services));

  const typed = app.withTypeProvider<ZodTypeProvider>();
  registerHealthRoutes(typed, services);
  registerSessionRoutes(typed, services);
  registerTokenRoutes(typed, services);
  registerSettingsRoutes(typed, services);
  registerParcelRoutes(typed, services);
  registerParcelCheckRoute(typed, services);
  registerSourceAskRoute(typed, services);
  registerLookupRoutes(typed, services);
  registerOrderRoutes(typed, services);
  registerReturnRoutes(typed, services);
  registerConnectionRoutes(typed, services);
  registerConnectionDataRoutes(typed, services);
  registerJobRoutes(typed, services);
  registerConsumerRoutes(typed, services);
  registerDataRoutes(typed, services);
  registerSignInRoutes(typed, services);
  registerCalendarRoutes(typed, services);
  registerImageRoutes(typed, services);
  registerTileRoutes(typed, services);
  registerDiagnosticsRoutes(typed, services);
  registerEventRoutes(typed, services);
  registerSyncRoutes(typed, services);
  registerPushRoutes(typed, services);
  registerThemeRoutes(typed, services);
  registerInstallRoutes(typed, services);
  registerTailscaleRoutes(typed, services);

  // Public, as the published document is: the API reference page reads it before any login.
  // Serialized once: the document is over 1 MB, and each docs page load would build it again.
  let openapi: string | undefined;
  app.get("/api/v1/openapi.json", { schema: { hide: true, security: [] } }, (_request, reply) => {
    openapi ??= JSON.stringify(app.swagger());
    return reply.type("application/json; charset=utf-8").send(openapi);
  });
  const scalar = scalarBundlePath();
  if (scalar !== null) registerDocsPage(app, scalar);
  const servesWebUi =
    options.webDir !== undefined &&
    (await registerWebUi(app, {
      root: options.webDir,
      trustIngressPath: options.trustedIngressAddress !== undefined,
      timeZone: services.config.timeZone,
      publicUrl: services.config.publicUrl,
      preview: {
        enabled: () => services.config.linkPreviews,
        parcel: (id) => services.parcels.repository.getVisible(id),
        order: (id) => services.orders.get(id),
        picture: (kind, id) => services.images.previewPath(kind, id),
        timeZone: services.config.timeZone,
      },
    }));
  if (!servesWebUi) {
    app.setNotFoundHandler((request, reply) =>
      reply.code(404).send(routeNotFound(request.method, request.url)),
    );
  }
  await app.ready();
  return app;
}
