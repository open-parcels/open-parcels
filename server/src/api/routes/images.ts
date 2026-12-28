import type { FastifyReply } from "fastify";
import { z } from "zod";
import { ImageProxyError } from "../../images/proxy.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { ApiError, notFound } from "../errors.js";

const PROXY_PATH = /^\/img\/([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{32})$/;

/** The pictures of these items, in their order; items without one are left out. */
function picturesOf(items: readonly { readonly image_url: string | null }[]): string[] {
  return items.map((item) => item.image_url).filter((url): url is string => url !== null);
}

/** Seconds a collage missing a picture may be kept. */
const PARTIAL_MAX_AGE = 60;

export function registerImageRoutes(app: TypedApp, services: Services): void {
  /** The items' pictures as one PNG, drawn from the proxied pictures; null when none loads. */
  const collage = (pictures: readonly string[]) =>
    services.collages.make(pictures, async (picture) => {
      const match = PROXY_PATH.exec(picture);
      if (match?.[1] === undefined || match[2] === undefined) return null;
      try {
        return (await services.images.get(match[1], match[2])).body;
      } catch {
        return null;
      }
    });
  // A collage missing a picture that failed to load is fetched again soon (AU-6-10).
  const send = (reply: FastifyReply, { png, complete }: { png: Buffer; complete: boolean }) =>
    reply
      .header("content-type", "image/png")
      .header("cache-control", `private, max-age=${complete ? 3600 : PARTIAL_MAX_AGE}`)
      .header("x-content-type-options", "nosniff")
      .send(png);

  app.get(
    "/api/v1/parcels/:id/picture",
    {
      preHandler: requireScope("read"),
      schema: {
        tags: ["images"],
        summary: "The parcel's item pictures as one square PNG.",
        description:
          "One picture alone, two side by side, three as two on top and one across the bottom, " +
          'then rows of three; more than nine show eight and "+N". 404 when none of its items ' +
          "has a picture. Used as the parcel's picture in the web UI and in Home Assistant.",
        params: z.object({ id: z.uuid() }),
      },
    },
    async (request, reply) => {
      const parcel = await services.parcels.repository.getVisible(request.params.id);
      const png = await collage(picturesOf(parcel?.items ?? []));
      if (png === null) {
        throw notFound("pictures");
      }
      return send(reply, png);
    },
  );

  app.get(
    "/api/v1/parcels/:id/delivery-photo",
    {
      preHandler: requireScope("read"),
      schema: {
        tags: ["images"],
        summary: "The carrier's proof-of-delivery photo, as this server kept it.",
        description:
          "Kept when a connection first reports it (the carrier's address expires). 404 when the " +
          "parcel has none or the photo was pruned from the delivery-photo cache.",
        params: z.object({ id: z.uuid() }),
      },
    },
    async (request, reply) => {
      const parcel = await services.db
        .selectFrom("parcels")
        .select("delivery_photo_ref")
        .where("id", "=", request.params.id)
        .executeTakeFirst();
      const ref = parcel?.delivery_photo_ref ?? null;
      const photo = ref === null ? undefined : await services.deliveryPhotos.cached(ref);
      if (
        photo === undefined ||
        (await services.parcels.repository.getVisible(request.params.id)) === undefined
      ) {
        throw notFound("delivery_photo");
      }
      return reply
        .header("content-type", photo.type)
        .header("cache-control", "private, max-age=86400")
        .header("x-content-type-options", "nosniff")
        .send(photo.body);
    },
  );

  app.get(
    "/api/v1/orders/:id/picture",
    {
      preHandler: requireScope("read"),
      schema: {
        tags: ["images"],
        summary: "The order's item pictures as one square PNG, laid out as a parcel's.",
        description: "404 when none of its items has a picture.",
        params: z.object({ id: z.uuid() }),
      },
    },
    async (request, reply) => {
      const order = await services.orders.get(request.params.id);
      const png = await collage(picturesOf(order?.items ?? []));
      if (png === null) {
        throw notFound("pictures");
      }
      return send(reply, png);
    },
  );

  app.get(
    "/img/preview/:kind/:file",
    {
      schema: {
        hide: true,
        security: [],
        params: z.object({
          kind: z.enum(["parcels", "orders"]),
          file: z.string().regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{32}\.png$/),
        }),
      },
    },
    async (request, reply) => {
      if (!services.config.linkPreviews) throw notFound("pictures");
      // Public on purpose: chat apps fetch a link preview's picture without a login. Only the
      // pages this server renders name one (signed), so ids cannot be tried out.
      const { kind } = request.params;
      const [id = "", signature = ""] = request.params.file.split(".");
      if (!services.images.isPreview(kind, id, signature)) throw notFound("pictures");
      const items =
        kind === "parcels"
          ? (await services.parcels.repository.getVisible(id))?.items
          : (await services.orders.get(id))?.items;
      const png = await collage(picturesOf(items ?? []));
      if (png === null) throw notFound("pictures");
      return reply
        .header("content-type", "image/png")
        .header("cache-control", `public, max-age=${png.complete ? 3600 : PARTIAL_MAX_AGE}`)
        .header("x-content-type-options", "nosniff")
        .send(png.png);
    },
  );

  app.get(
    "/img/:file",
    {
      preHandler: requireScope("read"),
      schema: {
        tags: ["images"],
        summary: "An item picture or delivery photo, served through this server.",
        description:
          "Addresses come from parcel data (`items[].image_url`); they are signed and cannot be made up.",
        params: z.object({ file: z.string().regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32}$/) }),
      },
    },
    async (request, reply) => {
      const [token = "", signature = ""] = request.params.file.split(".");
      try {
        const image = await services.images.get(token, signature);
        return await reply
          .header("content-type", image.type)
          .header("cache-control", "private, max-age=86400, immutable")
          .header("x-content-type-options", "nosniff")
          .send(image.body);
      } catch (error) {
        if (error instanceof ImageProxyError) {
          throw new ApiError(error.statusCode, "image", error.message, {
            status: error.statusCode,
          });
        }
        throw error;
      }
    },
  );
}
