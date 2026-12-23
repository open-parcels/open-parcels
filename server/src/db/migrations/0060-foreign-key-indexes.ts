import { sql, type Kysely } from "kysely";

/**
 * Indexes on foreign keys that lists filter on and cascading deletes follow, which scanned their
 * whole table before (AU-1-79), and the database guard for "one active job per connection"
 * (AU-1-96): two requests at once can no longer both start one. The active states must stay the
 * ones `jobs/store.ts` calls active.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.createIndex("items_order").on("items").column("order_id").execute();
  await db.schema
    .createIndex("return_items_order_item")
    .on("return_items")
    .column("order_item_id")
    .execute();
  await db.schema
    .createIndex("parcel_raw_connection")
    .on("parcel_raw")
    .column("connection_id")
    .execute();
  await db.schema
    .createIndex("live_state_connection")
    .on("live_state")
    .column("connection_id")
    .execute();
  await sql`create unique index jobs_one_active on jobs (connection_id) where state in ('queued', 'running', 'paused')`.execute(
    db,
  );
}
