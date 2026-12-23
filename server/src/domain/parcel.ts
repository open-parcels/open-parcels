import { z } from "zod";
import { TRANSPORTS } from "../parcels/transport.js";

/**
 * The canonical status list shared with the Home Assistant parcel suite. Every carrier maps its
 * own vocabulary onto exactly these values, so automations can target `out_for_delivery`
 * regardless of the carrier. Do not extend or rename.
 */
const PARCEL_STATUSES = [
  "registered",
  "in_transit",
  "out_for_delivery",
  "at_pickup_point",
  "delivered",
  "returning",
  "problem",
  "unknown",
] as const;
export type ParcelStatus = (typeof PARCEL_STATUSES)[number];
export const parcelStatusSchema = z.enum(PARCEL_STATUSES);

/** A stored status, or null when the column is empty or holds a value this version does not know. */
export function parseStatus(value: string | null): ParcelStatus | null {
  return value !== null && PARCEL_STATUSES.includes(value as ParcelStatus)
    ? (value as ParcelStatus)
    : null;
}

/** A stored status, with "unknown" for an empty or unknown value. */
export function statusOrUnknown(value: string | null): ParcelStatus {
  return parseStatus(value) ?? "unknown";
}

export const DIRECTIONS = ["receiving", "sending"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** States of a courier map session (parcel-live/1). */
export const LIVE_STATES = ["en_route", "next_stop", "delivered", "ended"] as const;
export type LiveState = (typeof LIVE_STATES)[number];

const LOCATION_SOURCES = ["courier", "event"] as const;
const LOCATION_PRECISIONS = ["exact", "street", "area"] as const;

const isoDateTime = z.iso.datetime({ offset: true });
const localDate = z.iso.date();

export const historyEntrySchema = z.object({
  timestamp: isoDateTime,
  status: parcelStatusSchema.nullable(),
  raw_status: z.string(),
  location: z.string().nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  /**
   * True when the coordinates were looked up from `location` (the place's centre) instead of
   * coming from the carrier; false otherwise, also when there are none.
   */
  approximate: z.boolean(),
  /**
   * The source that reported the scan: its connection (`connections[].connection_id`) and
   * provider; null for scans of a connection deleted since. Two sources reporting the same scan
   * (same moment, same text) show it once, under the one that reported it first.
   */
  connection_id: z.string().nullable(),
  provider: z.string().nullable(),
  /**
   * Straight-line kilometres from the home location, set by this server on the parcels it returns
   * (null without coordinates or a home); providers leave it out.
   */
  home_km: z.number().nonnegative().nullable().optional(),
  /**
   * km/h from the scan with coordinates before it (straight line over the time between, depots
   * included), set on a parcel's page; null for the first or without coordinates.
   */
  speed_kmh: z.number().int().nonnegative().nullable().optional(),
});
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

/** parcel-items/1: what is in the parcel. Images are served through the image proxy. */
const itemSchema = z.object({
  title: z.string(),
  image_url: z.string().nullable(),
  url: z.string().nullable(),
  quantity: z.number().int().positive().nullable(),
  price: z.number().nullable(),
  currency: z.string().nullable(),
});
export type Item = z.infer<typeof itemSchema>;

/** An order line: `parcel_id` is the parcel carrying it, null while that is not known. */
export const orderItemSchema = itemSchema.extend({ parcel_id: z.uuid().nullable() });
export type OrderItem = z.infer<typeof orderItemSchema>;

/** How a parcel without its own label is named (the "Default parcel label" setting). */
export const PARCEL_LABEL_MODES = ["tracking_number", "items"] as const;
export type ParcelLabelMode = (typeof PARCEL_LABEL_MODES)[number];

/**
 * parcel-live/1: the courier on the last mile. Coordinates are the courier's, never the
 * destination's, shown while the courier is on the road (the last stops included) and null once
 * the session has ended.
 */
const liveSchema = z.object({
  state: z.enum(LIVE_STATES),
  stops_away: z.number().int().nonnegative().nullable(),
  /** `stops_away` is only a lower bound: the carrier says "more than N stops". */
  stops_more: z.boolean(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  accuracy: z.number().nonnegative().nullable(),
  position_at: isoDateTime.nullable(),
  /** The courier's speed in km/h over about the last two minutes; null when not known. */
  speed_kmh: z.number().int().nonnegative().nullable(),
  message: z.string().nullable(),
  updated_at: isoDateTime,
});
export type Live = z.infer<typeof liveSchema>;

/** parcel-location/1: where the parcel is, as far as anything can tell. */
export const locationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  source: z.enum(LOCATION_SOURCES),
  precision: z.enum(LOCATION_PRECISIONS),
  name: z.string().nullable(),
  address: z.string().nullable(),
  at: isoDateTime.nullable(),
  /**
   * Straight-line kilometres from the home location, so clients need not work it out; null
   * without a home location.
   */
  home_km: z.number().nonnegative().nullable(),
});

/** Every connection kind: the providers' and the inbox. */
export const connectionKindSchema = z.enum(["account", "tracking", "shop", "mail"]);

const parcelConnectionRefSchema = z.object({
  connection_id: z.string(),
  provider: z.string(),
  label: z.string(),
  kind: connectionKindSchema,
  role: z.enum(["primary", "handoff", "mail"]),
  read_by: z
    .string()
    .nullable()
    .describe("Inboxes: id of the provider that read the email; null when the shared rules did."),
  last_seen_at: isoDateTime,
  ignored: z
    .boolean()
    .describe(
      "Unticked by the owner on this parcel: the source is no longer asked about it (`PATCH " +
        "/api/v1/parcels/{id}/sources/{connection_id}`); its earlier scans stay. Only tracking " +
        "sources can be unticked.",
    ),
  answer: z
    .enum(["found", "empty", "not_found"])
    .nullable()
    .describe(
      "A tracking source's last answer about the parcel: `found`; `empty`, it knows the number " +
        "but has nothing to say yet (never counts as found); `not_found`. Null before it " +
        "answered, and for other connections.",
    ),
  answered_at: isoDateTime.nullable(),
  next_ask_at: isoDateTime
    .nullable()
    .describe(
      "A ticked tracking source: when it asks about the parcel next (its connection's next run, " +
        "or later while it is held back after misses). Null for other connections, unticked " +
        "sources and paused connections.",
    ),
  lead: z
    .boolean()
    .describe(
      "The source that leads the parcel (decision record 0008): the best-ranked ticked tracking " +
        "source that found it. Its status and dates count (never moving the status back); the " +
        "others only add scans it lacks. The parcel's `carrier` does not follow it.",
    ),
});

const LOOKUP_STATES = ["pending", "found", "not_found"] as const;

/**
 * What the carrier said the last time a tracking connection asked about the code. `pending`: never
 * answered (or not followed by any tracking connection); `not_found`: the carrier was asked and did
 * not return the code. `since` is when the state began, `checked_at` the last time it was asked.
 */
const lookupSchema = z.object({
  state: z.enum(LOOKUP_STATES),
  since: isoDateTime.nullable(),
  checked_at: isoDateTime.nullable(),
});

/**
 * The normalised parcel every client sees. The first block mirrors the Home Assistant suite's
 * contract key for key; the rest are this service's additions. Keys are never omitted: unknown
 * values are null.
 *
 * `status` and `delivered` are the effective values: a manual status wins (§2.5). What the carrier
 * itself last said stays available as `carrier_status` and `carrier_delivered`.
 */
export const parcelSchema = z.object({
  carrier: z.string(),
  tracking_number: z.string(),
  sender: z.string().nullable(),
  receiver: z.string().nullable(),
  status: parcelStatusSchema,
  raw_status: z.string().nullable(),
  delivered: z.boolean(),
  delivered_at: isoDateTime.nullable(),
  expected_from: isoDateTime.nullable(),
  expected_to: isoDateTime.nullable(),
  /**
   * The expected delivery as local days (`YYYY-MM-DD` in the server's time zone) when it is whole
   * days, so clients need not guess from the times in their own zone; null when it has times.
   */
  expected_days: z.object({ from: localDate, to: localDate }).nullable(),
  pickup: z.boolean(),
  pickup_point: z.string().nullable(),
  /** The carrier's proof-of-delivery photo, kept by this server; null when there is none. */
  delivery_photo: z.string().nullable(),
  history: z.array(historyEntrySchema),
  url: z.string().nullable(),

  id: z.uuid(),
  direction: z.enum(DIRECTIONS),
  label: z.string().nullable(),
  /** The label, else (per the "Default parcel label" setting) the item names or the code. */
  display_name: z.string(),
  manual_status: parcelStatusSchema.nullable(),
  carrier_status: parcelStatusSchema,
  carrier_delivered: z.boolean(),
  archived_at: isoDateTime.nullable(),
  items: z.array(itemSchema),
  live: liveSchema.nullable(),
  /** Where the parcel is now: the live courier while one is shown, else `last_scan`. */
  location: locationSchema.nullable(),
  /** The newest scan that came with coordinates, also while a courier is shown. */
  last_scan: locationSchema.nullable(),
  /**
   * How the parcel travels, guessed from its newest scan that says (plane, ship, heli, train,
   * bike, van, truck), for the map's icon; `unknown` when none does.
   */
  transport: z.enum(TRANSPORTS),
  orders: z
    .array(
      z.object({
        shop: z.string(),
        order_number: z.string(),
        items: z.array(orderItemSchema),
        id: z.uuid(),
      }),
    )
    .describe(
      "The orders whose items the parcel carries, oldest first: none, one, or several that a shop " +
        "shipped together. `id` addresses one under /api/v1/orders.",
    ),
  connections: z.array(parcelConnectionRefSchema),
  lookup: lookupSchema,
  first_seen_at: isoDateTime,
  updated_at: isoDateTime,
});
export type Parcel = z.infer<typeof parcelSchema>;

/**
 * One line of a parcel's timeline, oldest first: the order (placed and its status changes), the
 * parcel's own status changes, the carrier's scans, courier-map updates (stops away), and the
 * order's returns and refunds.
 */
const timelineEntrySchema = z.object({
  at: isoDateTime,
  kind: z.enum(["order", "status", "tracking", "live", "return", "refund"]),
  /**
   * `order`: the order status (`ordered` when it was placed). `live`: `en_route`, `next_stop`,
   * `delivered` or `ended`. `return`: the return status. `refund`: `pending` or `issued`.
   * `status` and `tracking`: null (see `status`).
   */
  value: z.string().nullable(),
  /** `status`: the parcel's new status. `tracking`: the scan's normalised status, when known. */
  status: parcelStatusSchema.nullable(),
  /** `tracking`: what the carrier wrote. `live`: the courier map's message, if any. */
  text: z.string().nullable(),
  /** `tracking`: the provider of the source that reported the scan, when known. */
  provider: z.string().nullable(),
  location: z.string().nullable(),
  /** `live`: stops before this parcel's, when the courier map says. */
  stops_away: z.number().int().nullable(),
  /** `live`: `stops_away` is only a lower bound ("more than N stops"). */
  stops_more: z.boolean(),
  /** `live`: where the courier was, when the courier map said. */
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  /**
   * `tracking`: straight-line kilometres from the scan before that had coordinates; null for the
   * first, a scan without coordinates, or one under a kilometre away.
   */
  distance_km: z.number().nonnegative().nullable(),
});
export type TimelineEntry = z.infer<typeof timelineEntrySchema>;

/**
 * When the parcel usually arrives, learned from earlier parcels: how long they took from the same
 * step (scan text, status or stops away) to delivery. Null without enough earlier parcels.
 */
const predictionSchema = z.object({
  /** The middle of what earlier parcels took (median). */
  at: isoDateTime,
  /** The quicker and slower quarter of earlier parcels (25th and 75th percentile). */
  from: isoDateTime,
  to: isoDateTime,
  /** The step it was learned from: the newest scan or courier-map update of this parcel. */
  step: z.object({
    kind: z.enum(["tracking", "live"]),
    at: isoDateTime,
    /** The scan's text; for `live` null (see `stops_away`). */
    text: z.string().nullable(),
    status: parcelStatusSchema.nullable(),
    stops_away: z.number().int().nullable(),
    /**
     * Where it was (for `live` the place of the scan before). Earlier parcels at the same place
     * are learned from first, when there are enough of them.
     */
    location: z.string().nullable(),
    /** `live`: how far the courier was from home, in km, when home is set. */
    distance_km: z.number().nullable(),
  }),
  /**
   * What it was learned from: `distance`, earlier couriers as far from home (with as many stops
   * left); `place`, earlier parcels at the same place; `step`, the same step anywhere.
   */
  basis: z.enum(["distance", "place", "step"]),
  /** How long earlier parcels usually took from that step to delivery, in minutes (median). */
  usual_minutes: z.number().int(),
  /** How many earlier parcels it is learned from. */
  samples: z.number().int(),
  /** True when it is far from the carrier's or shop's expected delivery, or there is none. */
  differs: z.boolean(),
});
export type Prediction = z.infer<typeof predictionSchema>;

/** A place the courier map reported the parcel at. */
const courierPositionSchema = z.object({
  at: isoDateTime,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export type CourierPosition = z.infer<typeof courierPositionSchema>;

/** A courier position on a parcel's page, with how far it was from home (null without a home). */
const courierTrackPointSchema = courierPositionSchema.extend({
  home_km: z.number().nonnegative().nullable(),
  /** km/h from the position before (null for the first, under ten seconds or a GPS jump). */
  speed_kmh: z.number().int().nonnegative().nullable(),
});

/**
 * One parcel as its page shows it: the parcel, its whole timeline, every place its courier was at
 * (oldest first) and the learned arrival.
 */
export const parcelDetailSchema = parcelSchema.extend({
  timeline: z.array(timelineEntrySchema),
  courier_track: z.array(courierTrackPointSchema),
  prediction: predictionSchema.nullable(),
  /**
   * The way so far along the scans with coordinates and the courier's positions: straight-line
   * kilometres, hours from the first place to the newest, and the average km/h (time in depots
   * included). Null while it is under a kilometre or ten minutes.
   */
  trip: z
    .object({
      distance_km: z.number().nonnegative(),
      hours: z.number().nonnegative(),
      speed_kmh: z.number().int().nonnegative(),
    })
    .nullable(),
});

/** A parcel counts as active until it is delivered; a manual status always wins. */
export function effectiveStatus(parcel: {
  readonly status: ParcelStatus;
  readonly manual_status: ParcelStatus | null;
}): ParcelStatus {
  return parcel.manual_status ?? parcel.status;
}

/** Delivered as far as anyone should care: a manual status wins over the carrier's flag. */
export function effectiveDelivered(
  carrierDelivered: boolean,
  manualStatus: ParcelStatus | null,
): boolean {
  return manualStatus === null ? carrierDelivered : manualStatus === "delivered";
}
