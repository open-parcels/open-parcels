import { z } from "zod";
import { probeNumber, UnknownProbeProviderError } from "../../engine/probe.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { errorBodySchema, notFound } from "../errors.js";

const answerSchema = z.object({
  provider: z.string(),
  connection_id: z.string().nullable().describe("The tracking connection that asked; null: none."),
  outcome: z
    .enum(["found", "empty", "not_found", "not_asked", "no_connection", "waiting", "failed"])
    .describe(
      "`found`: at least one real answer; `empty`: only placeholder answers (`empty: true`); " +
        "`not_found`; `not_asked`: the provider left the number out (`asked`) or did nothing " +
        "(`idle`); `no_connection`: the provider has no tracking connection to ask with; " +
        "`waiting`: its connection is in a carrier's pause until `until`, so it was not asked; " +
        "`failed`: the provider threw (`error`).",
    ),
  snapshots: z
    .array(z.unknown())
    .optional()
    .describe("The provider's snapshots for the number, exactly as returned (camelCase)."),
  idle: z.string().optional(),
  until: z.iso.datetime({ offset: true }).optional(),
  error: z.object({ kind: z.string(), message: z.string() }).optional(),
});

/** `POST /api/v1/lookups`: ask providers about a number directly, storing nothing. */
export function registerLookupRoutes(app: TypedApp, services: Services): void {
  app.post(
    "/api/v1/lookups",
    {
      preHandler: requireScope("admin"),
      schema: {
        tags: ["connections"],
        summary: "Ask installed providers about a tracking number now, without adding a parcel.",
        description:
          "For admins and agents testing providers. Asks `provider` (an installed provider id), " +
          "or, without it, every installed provider whose `tracking.accepts` takes the number, " +
          "each through its tracking connection, forced past its cooldowns (the connection's " +
          "schedule and the provider's per-number recheck interval). Returns each provider's " +
          "raw snapshots. Read-only: no parcel, link or scan is stored, and the connection's " +
          "session is left as it was. The upstream's limits still hold: requests are paced per " +
          "host, a connection in a carrier's pause is not asked (`waiting`), and a 429 or a " +
          "captcha here pauses the connection as after a run.",
        body: z.object({
          tracking_number: z.string().min(1).max(64),
          provider: z.string().min(1).max(64).optional(),
        }),
        response: {
          200: z.object({ tracking_number: z.string(), answers: z.array(answerSchema) }),
          404: errorBodySchema,
        },
      },
    },
    async (request) => {
      const { tracking_number: raw, provider } = request.body;
      try {
        const answers = await probeNumber(services, raw, provider);
        return { tracking_number: raw, answers };
      } catch (error) {
        if (error instanceof UnknownProbeProviderError) throw notFound("provider");
        throw error;
      }
    },
  );
}
