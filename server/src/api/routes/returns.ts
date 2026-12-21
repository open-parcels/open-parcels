import { z } from "zod";
import { returnSchema } from "../../domain/return.js";
import { RETURN_VIEWS } from "../../returns/service.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { errorBodySchema, notFound } from "../errors.js";
import { markNextPage, pageQuery } from "../schemas.js";

const RETURN_PAGE_DEFAULT = 500;

const ABOUT =
  "A return is something sent back to a shop, per order. Connections (a shop account, return and " +
  "refund mails) create and update it; `status` goes `requested`, `label_created`, " +
  "`dropped_off`, `in_transit`, `received`, `refunded`, or ends `rejected` or `cancelled`. A " +
  "return not handed in by `return_by` (the server's local day) reads `expired`. `drop_off` " +
  "lists where it may be handed in (`kind`: `shop`, `parcel_locker`, `post_office`, `pickup`, " +
  "or `any` point of the carrier); `cost` says whether sending it back is free. Once a tracking " +
  "number is known, `parcel_id` is the outgoing parcel that tracks it. Returns hide while every " +
  "connection that reported them, or their order, is disabled. Changes fire `return.created` and " +
  "`return.updated`.";

export function registerReturnRoutes(app: TypedApp, services: Services): void {
  const read = requireScope("read");

  app.get(
    "/api/v1/returns",
    {
      preHandler: read,
      schema: {
        tags: ["returns"],
        summary: "List returns, newest first.",
        description:
          `${ABOUT} \`view\`: \`open\` (default; still going on), \`closed\` (refunded, ` +
          "rejected, cancelled or expired), or `all`. Pages of `limit` returns (default 500), " +
          "from `offset`; a full page carries the `X-Next-Offset` header with the offset of the " +
          "next page, the last page has none.",
        querystring: z.object({ view: z.enum(RETURN_VIEWS).default("open"), ...pageQuery(1000) }),
        response: { 200: z.array(returnSchema) },
      },
    },
    async (request, reply) => {
      const limit = request.query.limit ?? RETURN_PAGE_DEFAULT;
      const offset = request.query.offset ?? 0;
      // One more than asked tells whether another page follows.
      const page = await services.returns.list(request.query.view, { limit: limit + 1, offset });
      markNextPage(reply, offset, limit, page.length > limit);
      return page.slice(0, limit);
    },
  );

  app.get(
    "/api/v1/returns/:id",
    {
      preHandler: read,
      schema: {
        tags: ["returns"],
        summary: "One return.",
        description: ABOUT,
        params: z.object({ id: z.uuid() }),
        response: { 200: returnSchema, 404: errorBodySchema },
      },
    },
    async (request) => {
      const found = await services.returns.get(request.params.id);
      if (found === undefined) {
        throw notFound("return");
      }
      return found;
    },
  );
}
