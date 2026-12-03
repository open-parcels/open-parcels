import type { Kysely } from "kysely";
import type { Database } from "../db/schema.js";

/**
 * Which orders a parcel carries items of (`order_parcels`): often one, several when a shop packs
 * them together. Links only add up; they go with their order or parcel.
 */
export async function linkOrderParcel(
  db: Kysely<Database>,
  orderId: string,
  parcelId: string,
): Promise<void> {
  await db
    .insertInto("order_parcels")
    .values({ order_id: orderId, parcel_id: parcelId })
    .onConflict((oc) => oc.doNothing())
    .execute();
}

/** The ids of an order's parcels. */
export async function parcelsOfOrder(db: Kysely<Database>, orderId: string): Promise<string[]> {
  const rows = await db
    .selectFrom("order_parcels")
    .select("parcel_id")
    .where("order_id", "=", orderId)
    .execute();
  return rows.map((row) => row.parcel_id);
}
