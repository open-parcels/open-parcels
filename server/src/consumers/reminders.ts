import type { Kysely } from "kysely";
import type { Database } from "../db/schema.js";
import { localParts } from "../engine/tz.js";
import { localDay } from "../returns/repository.js";
import { addMs, DAY_MS } from "../clock.js";
import { EMPTY_DATA, type NotificationCandidate } from "./notify.js";

/** Reminded when the return-by day is this near. */
const DAYS_AHEAD = 2;
/** Not in the middle of the night: from this local hour on. */
const FROM_HOUR = 9;

/**
 * Returns that were started but not handed in, whose last day is near (`return_due`). Nothing
 * changes on that day, so no live event tells of it: the dispatcher asks every hour, and the key
 * keeps it to one reminder per return and return-by day.
 */
export async function dueReturns(
  db: Kysely<Database>,
  now: Date,
  timeZone: string,
): Promise<NotificationCandidate[]> {
  if (localParts(now, timeZone).hour < FROM_HOUR) return [];
  const rows = await db
    .selectFrom("returns")
    .innerJoin("orders", "orders.id", "returns.order_id")
    .select(["returns.id", "returns.return_by", "returns.parcel_id", "orders.shop"])
    .where("orders.deleted_at", "is", null)
    .where("returns.status", "in", ["requested", "label_created"])
    .where("returns.return_by", ">=", localDay(now, timeZone))
    .where("returns.return_by", "<=", localDay(addMs(now, DAYS_AHEAD * DAY_MS), timeZone))
    .execute();
  return rows.map((row) => ({
    key: `return:${row.id}:due:${row.return_by ?? ""}`,
    event: "return_due",
    direction: "sending",
    connections: [],
    data: {
      ...EMPTY_DATA,
      name: row.shop,
      shop: row.shop,
      parcel_id: row.parcel_id,
      expected_to: row.return_by,
    },
  }));
}
