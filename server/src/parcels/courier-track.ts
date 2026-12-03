import type { Kysely } from "kysely";
import type { Database } from "../db/schema.js";
import type { CourierPosition } from "../domain/parcel.js";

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
