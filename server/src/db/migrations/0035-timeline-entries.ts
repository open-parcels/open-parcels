import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";

/**
 * What happened to a parcel or order besides the carrier's scans, kept with its time for the
 * parcel timeline and for learning delivery times: order status changes, courier-map updates
 * (stops away, with the courier's position) and return and refund changes. Rows go with their
 * parcel, order or return.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await inTransaction(db, async () => {
    await db.schema
      .createTable("timeline_entries")
      .addColumn("id", "integer", (c) => c.primaryKey().autoIncrement())
      .addColumn("parcel_id", "text", (c) => c.references("parcels.id").onDelete("cascade"))
      .addColumn("order_id", "text", (c) => c.references("orders.id").onDelete("cascade"))
      .addColumn("return_id", "text", (c) => c.references("returns.id").onDelete("cascade"))
      .addColumn("at", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) =>
        c.notNull().check(sql`kind in ('order', 'live', 'return', 'refund')`),
      )
      .addColumn("value", "text", (c) => c.notNull())
      .addColumn("stops_away", "integer")
      .addColumn("message", "text")
      // `live`: where the courier was (owner's decision 2026-12-02: kept to learn arrival times).
      .addColumn("latitude", "real")
      .addColumn("longitude", "real")
      .execute();
    await db.schema
      .createIndex("timeline_entries_parcel")
      .on("timeline_entries")
      .columns(["parcel_id", "at"])
      .execute();
    await db.schema
      .createIndex("timeline_entries_order")
      .on("timeline_entries")
      .columns(["order_id", "at"])
      .execute();
    await db.schema
      .createIndex("timeline_entries_return")
      .on("timeline_entries")
      .column("return_id")
      .execute();
  });
}
