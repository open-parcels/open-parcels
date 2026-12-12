import type { Kysely } from "kysely";
import type { Database } from "../db/schema.js";
import type { CourierPosition, Parcel } from "../domain/parcel.js";
import { tripOf, type TimedPoint, type Trip } from "../geo/speed.js";

/** Positions come about every 30 s; the speed looks at the last two minutes. */
const RECENT_POSITIONS = 8;

/** Where the courier was with a parcel, oldest first. */
export function courierTrack(db: Kysely<Database>, parcelId: string): Promise<CourierPosition[]> {
  return db
    .selectFrom("courier_positions")
    .select(["at", "latitude", "longitude"])
    .where("parcel_id", "=", parcelId)
    .orderBy("at")
    .orderBy("id")
    .execute();
}

/** The courier's newest positions (enough for its speed), oldest first. */
export async function recentCourierTrack(
  db: Kysely<Database>,
  parcelId: string,
): Promise<CourierPosition[]> {
  const rows = await db
    .selectFrom("courier_positions")
    .select(["at", "latitude", "longitude"])
    .where("parcel_id", "=", parcelId)
    .orderBy("id", "desc")
    .limit(RECENT_POSITIONS)
    .execute();
  return rows.reverse();
}

/** Keeps a position unless the courier is still where it was last. */
export async function recordCourierPosition(
  db: Kysely<Database>,
  parcelId: string,
  position: CourierPosition,
): Promise<void> {
  const last = await db
    .selectFrom("courier_positions")
    .select(["latitude", "longitude"])
    .where("parcel_id", "=", parcelId)
    .orderBy("id", "desc")
    .limit(1)
    .executeTakeFirst();
  if (last?.latitude === position.latitude && last.longitude === position.longitude) return;
  await db
    .insertInto("courier_positions")
    .values({ parcel_id: parcelId, ...position })
    .execute();
}

/**
 * The way the parcel has come: its scans with coordinates and the courier's positions, oldest
 * first, as the web UI's journey draws it. Once the courier is on the road, an approximate scan
 * ("Delivered, Mainz") is the town's middle, not a place on the way, so it is left out.
 */
export function parcelTrip(parcel: Parcel, track: readonly CourierPosition[]): Trip | null {
  const tour = track[0]?.at;
  const scans: TimedPoint[] = parcel.history.flatMap((event) => {
    if (event.latitude === null || event.longitude === null) return [];
    if (event.approximate && tour !== undefined && event.timestamp > tour) return [];
    return [{ at: event.timestamp, latitude: event.latitude, longitude: event.longitude }];
  });
  return tripOf([...scans, ...track].sort((a, b) => a.at.localeCompare(b.at)));
}
