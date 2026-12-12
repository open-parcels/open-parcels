import { z } from "zod";
import {
  DIRECTIONS,
  parcelDetailSchema,
  parcelSchema,
  parcelStatusSchema,
  type Parcel,
} from "../../domain/parcel.js";
import { carrierByNumber } from "../../engine/sources.js";
import { setSourceIgnored } from "../../parcels/sources.js";
import {
  PARCEL_PAGE_DEFAULT,
  PARCEL_SORT_KEYS,
  parcelCounts,
  type ParcelSortKey,
} from "../../parcels/list-query.js";
import { DuplicateParcelError } from "../../parcels/service.js";
import { DeliveryPredictor } from "../../parcels/prediction.js";
import { courierTrack, parcelTrip } from "../../parcels/courier-track.js";
import { homeKm } from "../../parcels/repository.js";
import { legSpeeds } from "../../geo/speed.js";
import type { Point } from "../../geo/route-choice.js";
import { buildTimeline } from "../../parcels/timeline.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { ApiError, errorBodySchema, notFound } from "../errors.js";
import { idParams, markNextPage, pageQuery } from "../schemas.js";

const trackingNumberField = z.string().trim().min(4).max(64);

const booleanQuery = z.enum(["true", "false"]).transform((value) => value === "true");

/** `name` sorts ascending, `-name` descending. */
const sortQuery = z
  .enum([...PARCEL_SORT_KEYS, ...PARCEL_SORT_KEYS.map((key) => `-${key}` as const)])
  .transform((value) => ({
    key: value.replace(/^-/, "") as ParcelSortKey,
    desc: value.startsWith("-"),
  }));

const countSchema = z.number().int().nonnegative();

/** A courier faster than this between two fixes is a GPS jump. */
const COURIER_MAX_KMH = 200;
/** Between two scans a parcel may have flown. */
const SCAN_MAX_KMH = 1000;

/** Each scan with coordinates gets its speed from the one before (in time order). */
function withScanSpeeds(history: Parcel["history"]): Parcel["history"] {
  const placed = history
    .flatMap((entry) =>
      entry.latitude === null || entry.longitude === null
        ? []
        : [{ entry, at: entry.timestamp, latitude: entry.latitude, longitude: entry.longitude }],
    )
    .sort((a, b) => a.at.localeCompare(b.at));
  const speeds = legSpeeds(placed, SCAN_MAX_KMH);
  const byEntry = new Map(placed.map((point, index) => [point.entry, speeds[index] ?? null]));
  return history.map((entry) => ({ ...entry, speed_kmh: byEntry.get(entry) ?? null }));
}

/** A parcel as its page shows it: timeline, learned arrival, courier track and the trip so far. */
async function parcelDetail(
  db: Services["db"],
  predictor: DeliveryPredictor,
  parcel: Parcel,
  home: Point | null,
): Promise<z.infer<typeof parcelDetailSchema>> {
  const timeline = await buildTimeline(db, parcel);
  const prediction = await predictor.predict(parcel, timeline);
  const track = await courierTrack(db, parcel.id);
  // Each place says how far from home and how fast it was reached, so clients need not work it out.
  const trackSpeeds = legSpeeds(track, COURIER_MAX_KMH);
  const courier_track = track.map((point, index) => ({
    ...point,
    home_km: homeKm(home, point),
    speed_kmh: trackSpeeds[index] ?? null,
  }));
  const history = withScanSpeeds(parcel.history);
  const trip = parcelTrip(parcel, track);
  return { ...parcel, history, timeline, courier_track, prediction, trip };
}

export function registerParcelRoutes(app: TypedApp, services: Services): void {
  // Learns delivery times from earlier parcels for the parcel page's "usually arrives".
  const predictor = new DeliveryPredictor(
    services.db,
    services.clock,
    () => services.settings.home,
  );
  const read = requireScope("read");
  const write = requireScope("write");

  app.get(
    "/api/v1/parcels",
    {
      preHandler: read,
      schema: {
        tags: ["parcels"],
        summary: "List parcels, newest change first.",
        description:
          "Pages of `limit` parcels (default 500), from `offset`. A full page carries the " +
          "`X-Next-Offset` header with the offset of the next page; the last page has none. " +
          "`q` keeps parcels in which every word appears in the tracking number, label, " +
          "carrier, status, the carrier's status text, an item name, or the order's shop, " +
          "number or name. `sort` (default `-updated_at`): `updated_at`, `name` (label, else " +
          "item names in that label mode, else tracking number), `status`, `lookup`, " +
          "`carrier` or `expected`; a leading `-` sorts descending, parcels without a value " +
          "come last.",
        querystring: z.object({
          active: booleanQuery.optional(),
          status: parcelStatusSchema.optional(),
          carrier: z.string().max(64).optional(),
          include_archived: booleanQuery.optional(),
          include_history: booleanQuery.optional(),
          q: z.string().max(200).optional(),
          sort: sortQuery.optional(),
          ...pageQuery(1000),
        }),
        response: { 200: z.array(parcelSchema) },
      },
    },
    async (request, reply) => {
      const query = request.query;
      const limit = query.limit ?? PARCEL_PAGE_DEFAULT;
      const offset = query.offset ?? 0;
      const parcels = await services.parcels.repository.list(
        {
          ...(query.active === undefined ? {} : { active: query.active }),
          ...(query.status === undefined ? {} : { status: query.status }),
          ...(query.carrier === undefined
            ? {}
            : { carrier: services.registry.resolve(query.carrier) }),
          ...(query.include_archived === undefined
            ? {}
            : { includeArchived: query.include_archived }),
          ...(query.q === undefined ? {} : { search: query.q }),
          ...(query.sort === undefined ? {} : { sort: query.sort }),
          // One more than asked tells whether another page follows.
          limit: limit + 1,
          offset,
        },
        query.include_history === true,
      );
      markNextPage(reply, offset, limit, parcels.length > limit);
      return parcels.slice(0, limit);
    },
  );

  registerParcelCountRoute(app, services);

  app.get(
    "/api/v1/parcels/:id",
    {
      preHandler: read,
      schema: {
        tags: ["parcels"],
        summary: "One parcel with its full history, its timeline and when it usually arrives.",
        description:
          "`timeline` tells the whole story oldest first (order, scans, courier map, returns); " +
          "`prediction` is learned from how long earlier parcels took from the same step; `trip` is " +
          "the way so far with its average speed.",
        params: idParams,
        response: { 200: parcelDetailSchema, 404: errorBodySchema },
      },
    },
    async (request) => {
      const parcel = await services.parcels.repository.getVisible(request.params.id);
      if (parcel === undefined) {
        throw notFound("parcel");
      }
      return parcelDetail(services.db, predictor, parcel, services.settings.home);
    },
  );

  registerCreateRoute(app, services);

  app.patch(
    "/api/v1/parcels/:id",
    {
      preHandler: write,
      schema: {
        tags: ["parcels"],
        summary:
          "Rename, override the status, or archive a parcel. A manual status is never overwritten by carrier updates.",
        params: idParams,
        body: z.object({
          label: z.string().max(120).nullable().optional(),
          manual_status: parcelStatusSchema.nullable().optional(),
          archived: z.boolean().optional(),
        }),
        response: { 200: parcelSchema, 404: errorBodySchema },
      },
    },
    async (request) => {
      const body = request.body;
      const parcel = await services.parcels.update(request.params.id, {
        ...(body.label === undefined ? {} : { label: body.label }),
        ...(body.manual_status === undefined ? {} : { manualStatus: body.manual_status }),
        ...(body.archived === undefined ? {} : { archived: body.archived }),
      });
      if (parcel === undefined) {
        throw notFound("parcel");
      }
      return parcel;
    },
  );

  registerSourceRoute(app, services);

  app.delete(
    "/api/v1/parcels/:id",
    {
      preHandler: write,
      schema: {
        tags: ["parcels"],
        summary: "Stop tracking and delete a parcel.",
        params: idParams,
        response: { 204: z.null(), 404: errorBodySchema },
      },
    },
    async (request, reply) => {
      if (!(await services.parcels.delete(request.params.id))) {
        throw notFound("parcel");
      }
      return reply.code(204).send(null);
    },
  );
}

/** `POST /api/v1/parcels`: start tracking a number; the server decides whom to ask. */
function registerCreateRoute(app: TypedApp, services: Services): void {
  app.post(
    "/api/v1/parcels",
    {
      preHandler: requireScope("write"),
      schema: {
        tags: ["parcels"],
        summary: "Start tracking a tracking number.",
        description:
          "Every installed provider whose `tracking.accepts` takes the number is asked about it " +
          "(decision record 0008); the parcel's `carrier` is the best of them, and later the " +
          "source that leads it. There is no carrier to choose: `carrier` is still accepted from " +
          "older clients and ignored.",
        body: z.object({
          carrier: z
            .string()
            .max(64)
            .optional()
            .describe("Ignored: the server decides which providers to ask."),
          tracking_number: trackingNumberField,
          direction: z.enum(DIRECTIONS).default("receiving"),
          label: z.string().max(120).nullable().default(null),
        }),
        response: { 201: parcelSchema, 400: errorBodySchema, 409: errorBodySchema },
      },
    },
    async (request, reply) => {
      const { tracking_number: trackingNumber, direction, label } = request.body;
      const carrier = await carrierByNumber(
        services.db,
        services.registry,
        services.clock,
        trackingNumber,
      );
      if (carrier === undefined) {
        throw new ApiError(
          400,
          "carrier_not_detected",
          "No installed provider takes this tracking number. Install the carrier's provider, or " +
            "add a lookup service (Universal lookup, 17TRACK).",
        );
      }
      try {
        const parcel = await services.parcels.create({
          carrier,
          trackingNumber,
          direction,
          label,
        });
        return await reply.code(201).send(parcel);
      } catch (error) {
        if (error instanceof DuplicateParcelError) {
          throw new ApiError(
            409,
            "duplicate",
            `This parcel is already tracked as ${error.existingId}.`,
            { parcel_id: error.existingId },
          );
        }
        throw error;
      }
    },
  );
}

/** `PATCH /api/v1/parcels/{id}/sources/{connection_id}`: tick or untick one source of a parcel. */
function registerSourceRoute(app: TypedApp, services: Services): void {
  app.patch(
    "/api/v1/parcels/:id/sources/:connection_id",
    {
      preHandler: requireScope("write"),
      schema: {
        tags: ["parcels"],
        summary: "Tick or untick one tracking source of a parcel.",
        description:
          "`ignored: true`: the source (one of the parcel's `connections`, a tracking one) is no " +
          "longer asked about this parcel; its earlier scans stay, and it no longer counts for " +
          "the lookup state or the lead. `ignored: false` asks it again at once. Returns the " +
          "parcel. Not a tracking source: `invalid_request`.",
        params: z.object({ id: z.uuid(), connection_id: z.string().min(1).max(64) }),
        body: z.object({ ignored: z.boolean() }),
        response: { 200: parcelSchema, 400: errorBodySchema, 404: errorBodySchema },
      },
    },
    async (request) => {
      const { id, connection_id: connectionId } = request.params;
      if ((await services.parcels.repository.getVisible(id)) === undefined) {
        throw notFound("parcel");
      }
      const { ignored } = request.body;
      const change = await setSourceIgnored(
        services.db,
        services.clock,
        { parcelId: id, connectionId },
        ignored,
      );
      if (change === "no_such_source") throw notFound("connection");
      if (change === "not_tracking") {
        throw new ApiError(
          400,
          "invalid_request",
          "Only a tracking source can be unticked; an inbox or a shop reports what it reads.",
        );
      }
      if (change === "changed") {
        if (!ignored) await services.connections.requestRun(connectionId);
        await services.bus.notify();
        services.scheduler.wake();
      }
      const parcel = await services.parcels.repository.getVisible(id);
      if (parcel === undefined) throw notFound("parcel");
      return parcel;
    },
  );
}

/** `GET /api/v1/parcels/counts`: what the Connections page and the parcel filters show. */
function registerParcelCountRoute(app: TypedApp, services: Services): void {
  app.get(
    "/api/v1/parcels/counts",
    {
      preHandler: requireScope("read"),
      schema: {
        tags: ["parcels"],
        summary: "How many parcels there are, per carrier and per connection.",
        description:
          "Visible parcels, archived ones included. `active`: not delivered and not archived; " +
          "`delivered`: delivered, archived or not; `archived`: archived. `carriers`: parcels " +
          "per carrier. `connections`: per connection that reported parcels, each parcel " +
          "counted once.",
        response: {
          200: z.object({
            active: countSchema,
            delivered: countSchema,
            archived: countSchema,
            carriers: z.array(z.object({ carrier: z.string(), parcels: countSchema })),
            connections: z.array(
              z.object({
                connection_id: z.string(),
                active: countSchema,
                delivered: countSchema,
                total: countSchema,
              }),
            ),
          }),
        },
      },
    },
    () => parcelCounts(services.db),
  );
}
