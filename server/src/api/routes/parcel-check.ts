import { z } from "zod";
import { askSource, checkParcel } from "../../parcels/check.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { ApiError, errorBodySchema, notFound } from "../errors.js";
import { idParams } from "../schemas.js";

const labels = z.array(z.string());

/** `POST /api/v1/parcels/:id/check`: the "Check now" button on a parcel's page. */
export function registerParcelCheckRoute(app: TypedApp, services: Services): void {
  app.post(
    "/api/v1/parcels/:id/check",
    {
      preHandler: requireScope("write"),
      schema: {
        tags: ["parcels"],
        summary: "Ask everything that knows about a parcel again, now.",
        description:
          "Runs every connection that reports the parcel or one of its orders, then reads the " +
          "courier map again. Every ticked tracking source really asks: a source that ran a " +
          "moment ago, one held back after misses and one whose provider asked the number " +
          "recently all ask again (their cooldowns are skipped). Only a carrier's own pause (HTTP " +
          "429, Retry-After) still makes a source wait (`waiting`). Answers at once, with the " +
          "connections' names; news arrives as live events.",
        params: idParams,
        response: {
          202: z.object({
            checking: labels.describe("Asked now."),
            recent: labels.describe("Always empty: a check always asks. Kept for older clients."),
            waiting: labels.describe("The carrier asked us to wait; asked as soon as it allows."),
          }),
          404: errorBodySchema,
        },
      },
    },
    async (request, reply) => {
      const parcel = await services.parcels.repository.getVisible(request.params.id);
      if (parcel === undefined) {
        throw notFound("parcel");
      }
      return reply.code(202).send(await checkParcel(services, parcel));
    },
  );
}

/** `POST /api/v1/parcels/:id/sources/:connection_id/ask`: one source's "ask now". */
export function registerSourceAskRoute(app: TypedApp, services: Services): void {
  app.post(
    "/api/v1/parcels/:id/sources/:connection_id/ask",
    {
      preHandler: requireScope("write"),
      schema: {
        tags: ["parcels"],
        summary: "Ask one tracking source about a parcel, now.",
        description:
          "Runs the source (one of the parcel's ticked tracking `connections`) now and has it " +
          "ask about this parcel whatever its cooldowns say: the run's own schedule, the " +
          "held-back `next_ask_at` after misses, and the provider's per-number recheck interval. " +
          "A carrier's own pause (HTTP 429) still holds: then `deferred_until` says when it asks. " +
          "Unticked source or not a tracking one: `invalid_request`.",
        params: z.object({ id: z.uuid(), connection_id: z.string().min(1).max(64) }),
        response: {
          202: z.object({
            deferred_until: z.iso
              .datetime({ offset: true })
              .nullable()
              .describe("Null: asked now. Otherwise the carrier's pause ends then."),
          }),
          400: errorBodySchema,
          404: errorBodySchema,
        },
      },
    },
    async (request, reply) => {
      const { id, connection_id: connectionId } = request.params;
      if ((await services.parcels.repository.getVisible(id)) === undefined) {
        throw notFound("parcel");
      }
      const asked = await askSource(services, id, connectionId);
      if (asked.kind === "no_such_source") throw notFound("connection");
      if (asked.kind !== "asked") {
        throw new ApiError(
          400,
          "invalid_request",
          asked.kind === "ignored"
            ? "This source is unticked on the parcel; tick it to ask it again."
            : "Only a tracking source can be asked; an inbox or a shop reports what it reads.",
        );
      }
      return reply.code(202).send({ deferred_until: asked.deferredUntil });
    },
  );
}
