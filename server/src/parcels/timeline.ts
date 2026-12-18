import type { Kysely } from "kysely";
import type { Database } from "../db/schema.js";
import { knownAddresses } from "../geo/courier-addresses.js";
import { legsKm } from "../geo/speed.js";
import { parseStatus, type Parcel, type TimelineEntry } from "../domain/parcel.js";

const EMPTY = {
  value: null,
  status: null,
  text: null,
  provider: null,
  location: null,
  stops_away: null,
  stops_more: false,
  latitude: null,
  longitude: null,
  distance_km: null,
} as const;

type HistoryEntry = Parcel["history"][number];

/** Each scan with coordinates and how far it is from the scan with coordinates before it. */
function scanLegs(history: readonly HistoryEntry[]): Map<HistoryEntry, number | null> {
  const placed = history
    .flatMap((event) =>
      event.latitude === null || event.longitude === null
        ? []
        : [{ event, at: event.timestamp, latitude: event.latitude, longitude: event.longitude }],
    )
    .sort((a, b) => a.at.localeCompare(b.at));
  const legs = legsKm(placed);
  return new Map(placed.map((point, index) => [point.event, legs[index] ?? null]));
}

function byTime(a: TimelineEntry, b: TimelineEntry): number {
  return a.at.localeCompare(b.at);
}

/**
 * A parcel's whole story, oldest first: when the order was placed and how its status moved on,
 * how the parcel's own status moved on, the carrier's scans, the courier map's updates, and the order's returns and refunds. Things
 * stored before the timeline existed are told from the rows themselves (order date, return start,
 * issued refund, delivery time).
 */
export async function buildTimeline(
  db: Kysely<Database>,
  parcel: Parcel,
): Promise<TimelineEntry[]> {
  const orderIds = parcel.orders.map((order) => order.id);
  const [stored, orders, returns] = await Promise.all([
    db
      .selectFrom("timeline_entries")
      .selectAll()
      .where((eb) =>
        orderIds.length === 0
          ? eb("parcel_id", "=", parcel.id)
          : eb.or([eb("parcel_id", "=", parcel.id), eb("order_id", "in", orderIds)]),
      )
      .orderBy("at")
      .orderBy("id")
      .execute(),
    orderIds.length === 0
      ? Promise.resolve([])
      : db.selectFrom("orders").select("placed_at").where("id", "in", orderIds).execute(),
    orderIds.length === 0
      ? Promise.resolve([])
      : db
          .selectFrom("returns")
          .select(["id", "status", "refund_status", "created_at", "updated_at"])
          .where("order_id", "in", orderIds)
          .execute(),
  ]);
  const entries: TimelineEntry[] = [];
  // Orders placed at the same time are one line.
  for (const placedAt of new Set(orders.map((order) => order.placed_at))) {
    if (placedAt === null) continue;
    entries.push({ ...EMPTY, at: placedAt, kind: "order", value: "ordered" });
  }
  const positions = stored.flatMap(({ latitude, longitude }) =>
    latitude === null || longitude === null ? [] : [{ latitude, longitude }],
  );
  const addressOf = await knownAddresses(db, positions);
  for (const row of stored) {
    if (row.kind === "status") {
      entries.push({ ...EMPTY, at: row.at, kind: "status", status: parseStatus(row.value) });
      continue;
    }
    const { latitude, longitude } = row;
    entries.push({
      ...EMPTY,
      at: row.at,
      kind: row.kind,
      value: row.value,
      text: row.message,
      stops_away: row.stops_away,
      stops_more: row.stops_more === 1,
      location:
        latitude === null || longitude === null
          ? null
          : (addressOf({ latitude, longitude }) ?? null),
      latitude,
      longitude,
    });
  }
  const legs = scanLegs(parcel.history);
  for (const event of parcel.history) {
    entries.push({
      ...EMPTY,
      at: event.timestamp,
      kind: "tracking",
      status: event.status,
      text: event.raw_status,
      provider: event.provider,
      location: event.location,
      distance_km: legs.get(event) ?? null,
    });
  }
  const deliveredScan = parcel.history.some((event) => event.status === "delivered");
  if (parcel.delivered && parcel.delivered_at !== null && !deliveredScan) {
    entries.push({ ...EMPTY, at: parcel.delivered_at, kind: "tracking", status: "delivered" });
  }
  for (const row of returns) {
    const own = stored.filter((entry) => entry.return_id === row.id);
    if (!own.some((entry) => entry.kind === "return")) {
      entries.push({ ...EMPTY, at: row.created_at, kind: "return", value: row.status });
    }
    if (row.refund_status === "issued" && !own.some((entry) => entry.kind === "refund")) {
      entries.push({ ...EMPTY, at: row.updated_at, kind: "refund", value: "issued" });
    }
  }
  return entries.sort(byTime);
}
