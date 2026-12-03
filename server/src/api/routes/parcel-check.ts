import { z } from "zod";
import { checkParcel } from "../../parcels/check.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { errorBodySchema, notFound } from "../errors.js";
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
          "courier map again. Answers at once, with the connections' names; news arrives as live events.",
        params: idParams,
        response: {
          202: z.object({
            checking: labels.describe("Asked now."),
            recent: labels.describe("Asked less than a minute ago, so not again."),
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
