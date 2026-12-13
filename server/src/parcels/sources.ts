import type { Kysely } from "kysely";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import type { Parcel } from "../domain/parcel.js";
import { refreshLookupStates } from "../engine/source-answers.js";
import { announceParcelUpdate, type Changes } from "../events/changes.js";
import { ParcelRepository, type Presentation } from "./repository.js";

/** What ticking or unticking one of a parcel's sources did. */
export type SourceChange = "changed" | "unchanged" | "no_such_source" | "not_tracking";

/** What a tick changes of a parcel, as `parcel.updated` names it. */
function sourceFacts(parcel: Parcel): Record<string, string | number | null> {
  return {
    sources_asked: parcel.connections.filter(
      (source) => source.kind === "tracking" && !source.ignored,
    ).length,
    lead: parcel.connections.find((source) => source.lead)?.connection_id ?? null,
    lookup_state: parcel.lookup.state,
  };
}

function changesBetween(before: Parcel, after: Parcel): Changes {
  const old = sourceFacts(before);
  const now = sourceFacts(after);
  return Object.fromEntries(
    Object.keys(now)
      .filter((key) => old[key] !== now[key])
      .map((key) => [key, { old: old[key] ?? null, new: now[key] ?? null }]),
  );
}

/**
 * Ticks or unticks one tracking source of a parcel (decision record 0008). Unticked, it is never
 * asked about the parcel again and stops counting for its lookup state and lead; its scans stay.
 * Ticked again, it starts over: no misses held against it, asked on its next run whatever its
 * provider's recheck interval says. A change is
 * announced as `parcel.updated`, like any other change of a parcel.
 */
export async function setSourceIgnored(
  db: Kysely<Database>,
  env: { readonly clock: Clock; readonly presentation: Presentation },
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
    const parcels = new ParcelRepository(trx, env.presentation);
    const before = await parcels.get(link.parcelId);
    await trx
      .updateTable("parcel_connections")
      .set(ignored ? { ignored: 1 } : { ignored: 0, misses: 0, next_ask_at: null, ask_now: 1 })
      .where("parcel_id", "=", link.parcelId)
      .where("connection_id", "=", link.connectionId)
      .execute();
    await refreshLookupStates(trx, env.clock, [link.parcelId]);
    await trx
      .updateTable("parcels")
      .set({ updated_at: isoNow(env.clock) })
      .where("id", "=", link.parcelId)
      .execute();
    const after = await parcels.get(link.parcelId);
    if (before !== undefined && after !== undefined) {
      await announceParcelUpdate(trx, env.clock, after, changesBetween(before, after));
    }
    return "changed";
  });
}
