import type { Kysely } from "kysely";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import {
  followLeads,
  leadCandidates,
  lookupStates,
  storeLookupStates,
} from "../engine/source-answers.js";

/** What ticking or unticking one of a parcel's sources did. */
export type SourceChange = "changed" | "unchanged" | "no_such_source" | "not_tracking";

/**
 * Ticks or unticks one tracking source of a parcel (decision record 0008). Unticked, it is never
 * asked about the parcel again and stops counting for its lookup state and lead; its scans stay.
 * Ticked again, it starts over: no misses held against it, asked on its next run.
 */
export async function setSourceIgnored(
  db: Kysely<Database>,
  clock: Clock,
  link: { readonly parcelId: string; readonly connectionId: string },
  ignored: boolean,
): Promise<SourceChange> {
  return db.transaction().execute(async (trx) => {
    const row = await trx
      .selectFrom("parcel_connections")
      .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
      .select(["connections.kind", "parcel_connections.ignored"])
      .where("parcel_connections.parcel_id", "=", link.parcelId)
      .where("parcel_connections.connection_id", "=", link.connectionId)
      .executeTakeFirst();
    if (row === undefined) return "no_such_source";
    if (row.kind !== "tracking") return "not_tracking";
    if ((row.ignored === 1) === ignored) return "unchanged";
    await trx
      .updateTable("parcel_connections")
      .set(ignored ? { ignored: 1 } : { ignored: 0, misses: 0, next_ask_at: null })
      .where("parcel_id", "=", link.parcelId)
      .where("connection_id", "=", link.connectionId)
      .execute();
    const links = await leadCandidates(trx, [link.parcelId]);
    await storeLookupStates(trx, clock, lookupStates(links, [link.parcelId]));
    await followLeads(trx, { clock }, [link.parcelId], links);
    await trx
      .updateTable("parcels")
      .set({ updated_at: isoNow(clock) })
      .where("id", "=", link.parcelId)
      .execute();
    return "changed";
  });
}
