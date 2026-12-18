import type { Insertable, Kysely, Transaction } from "kysely";
import { isoNow, type Clock } from "../clock.js";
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

/**
 * Keeps a parcel's status change (its effective status, the owner's own included) and the status
 * it was first seen with, dated when this server saw it: the live tracker counts how long a
 * parcel has been out for delivery from here. Nothing is kept when the status stayed the same.
 */
export async function recordStatus(
  db: Db,
  clock: Clock,
  change: { readonly parcelId: string; readonly before: string | null; readonly after: string },
): Promise<void> {
  if (change.before === change.after) return;
  await recordTimeline(db, {
    parcel_id: change.parcelId,
    at: isoNow(clock),
    kind: "status",
    value: change.after,
    stops_away: null,
    stops_more: 0,
    message: null,
  });
}
