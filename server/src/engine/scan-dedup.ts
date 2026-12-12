import type { Kysely } from "kysely";
import type { Database } from "../db/schema.js";
import type { SnapshotEvent } from "../provider/snapshot.js";

/** A scan's text as sources are compared: letters and digits only, lower case, single-spaced. */
function normalisedText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function key(at: string, text: string): string {
  const time = Date.parse(at);
  return `${Number.isNaN(time) ? at : String(time)}\u0000${normalisedText(text)}`;
}

/**
 * Scans of `history` another source of the parcel already stored (the same moment, the same text
 * after normalising): two sources reporting one scan show it once (decision record 0008). The
 * source's own earlier entries are not counted; they are kept apart by their fingerprint.
 */
export async function scansOfOtherSources(
  db: Kysely<Database>,
  parcelId: string,
  connectionId: string,
  history: readonly SnapshotEvent[],
): Promise<Set<SnapshotEvent>> {
  if (history.length === 0) return new Set();
  const stored = await db
    .selectFrom("parcel_events")
    .select(["at", "raw_status"])
    .where("parcel_id", "=", parcelId)
    .where((eb) =>
      eb.or([eb("connection_id", "is", null), eb("connection_id", "!=", connectionId)]),
    )
    .execute();
  if (stored.length === 0) return new Set();
  const known = new Set(stored.map((row) => key(row.at, row.raw_status)));
  return new Set(history.filter((event) => known.has(key(event.at, event.rawStatus))));
}
