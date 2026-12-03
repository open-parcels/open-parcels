import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";

/**
 * Every place the courier map reported a parcel at, for the journey on its page (owner's decision
 * 2026-12-03; before, only changes of the stop count kept one, in the timeline).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await inTransaction(db, async () => {
    await db.schema
      .createTable("courier_positions")
      .addColumn("id", "integer", (c) => c.primaryKey().autoIncrement())
      .addColumn("parcel_id", "text", (c) =>
        c.notNull().references("parcels.id").onDelete("cascade"),
      )
      .addColumn("at", "text", (c) => c.notNull())
      .addColumn("latitude", "real", (c) => c.notNull())
      .addColumn("longitude", "real", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("courier_positions_parcel")
      .on("courier_positions")
      .columns(["parcel_id", "at"])
      .execute();
    await sql`
      insert into courier_positions (parcel_id, at, latitude, longitude)
      select parcel_id, at, latitude, longitude from timeline_entries
      where kind = 'live' and parcel_id is not null
        and latitude is not null and longitude is not null
      order by at, id
    `.execute(db);
  });
}
