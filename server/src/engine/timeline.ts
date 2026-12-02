import type { Insertable, Kysely, Transaction } from "kysely";
import type { Database } from "../db/schema.js";

type Db = Kysely<Database> | Transaction<Database>;
type Entry = Insertable<Database["timeline_entries"]>;

/**
 * Keeps one timeline entry: an order status change, a courier-map update, or a return or refund
 * change, with its time. The carrier's own scans stay in `parcel_events`.
 */
export async function recordTimeline(db: Db, entry: Entry): Promise<void> {
  await db.insertInto("timeline_entries").values(entry).execute();
}
