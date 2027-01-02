import type { Expression, ExpressionBuilder, Kysely, SqlBool } from "kysely";
import { DAY_MS, isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import { appendEvent } from "../events/bus.js";
import { parcelEventPayload } from "../events/payload.js";
import { deleteParcels } from "../parcels/bulk-delete.js";
import { providerIsOff } from "./providers-off.js";
import { ParcelRepository, RAW_PRESENTATION, type Presentation } from "../parcels/repository.js";

export interface RetentionPolicy {
  /** Delivered parcels leave the default lists this many days after delivery. */
  readonly archiveAfterDays: number;
  /**
   * Archived parcels, with their history and items, are deleted this many days after archiving;
   * 0 keeps them forever (the default), and raw carrier payloads are then kept too. Parcels an
   * import job stored (`imported_at`) are never deleted on their own.
   */
  readonly deleteAfterDays: number;
  /** Raw carrier payloads are dropped this many days after delivery. */
  readonly rawAfterDays: number;
  /**
   * Undelivered parcels the carrier has answered "not found" for this many days without a break
   * are archived (not deleted, and no `parcel.removed`). 0 turns it off. A manual status keeps
   * the parcel.
   */
  readonly notFoundArchiveDays: number;
}

export interface RetentionResult {
  readonly archived: number;
  readonly notFoundArchived: number;
  readonly deleted: number;
  readonly rawDropped: number;
}

/**
 * Delivered as every client sees it: a manual status wins over the carrier's (a parcel marked
 * delivered by hand counts, one the owner set back to "in transit" does not).
 */
export function effectivelyDelivered(
  eb: ExpressionBuilder<Database, "parcels">,
): Expression<SqlBool> {
  return eb.or([
    eb.and([eb("manual_status", "is", null), eb("delivered", "=", 1)]),
    eb("manual_status", "=", "delivered"),
  ]);
}

/** Delivered before `iso`: by the carrier's delivery time, else when it was marked by hand. */
function deliveredBefore(iso: string) {
  return (eb: ExpressionBuilder<Database, "parcels">) =>
    eb.and([effectivelyDelivered(eb), eb(eb.fn.coalesce("delivered_at", "manual_at"), "<", iso)]);
}

/**
 * Archives the parcels in `ids`, firing `parcel.archived` for each, so clients that keep state
 * from events drop them from their active lists without a full reload.
 */
/** `archive_reason` of a parcel retention archived because no source found it for long. */
export const NOT_FOUND_ARCHIVE = "not_found";
/** `archive_reason` of a parcel archived because every source stopped listing it. */
export const REMOVED_ARCHIVE = "removed";

async function archive(
  trx: Kysely<Database>,
  clock: Clock,
  presentation: Presentation,
  ids: readonly string[],
  reason: string | null = null,
): Promise<number> {
  const at = isoNow(clock);
  const repository = new ParcelRepository(trx, presentation);
  for (const id of ids) {
    await trx
      .updateTable("parcels")
      .set({ archived_at: at, archive_reason: reason })
      .where("id", "=", id)
      .execute();
    const parcel = await repository.get(id);
    if (parcel !== undefined) {
      await appendEvent(trx, clock, {
        type: "parcel.archived",
        parcelId: id,
        payload: parcelEventPayload({ ...parcel, history: [] }),
      });
    }
  }
  return ids.length;
}

/** A parcel's ticked tracking sources, for a `parcels` query. */
const tickedSources = (eb: ExpressionBuilder<Database, "parcels">) =>
  eb
    .selectFrom("parcel_connections")
    .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
    .select("parcel_connections.parcel_id")
    .whereRef("parcel_connections.parcel_id", "=", "parcels.id")
    .where("connections.kind", "=", "tracking")
    .where("parcel_connections.ignored", "=", 0);

/**
 * "Not found" is only an answer while somebody asks: a parcel whose sources are switched off, all
 * that ever answered, waits for them (#33).
 */
const stillAsked = (eb: ExpressionBuilder<Database, "parcels">) =>
  eb.or([
    eb.not(eb.exists(tickedSources(eb).where(providerIsOff))),
    eb.exists(
      tickedSources(eb)
        .where("parcel_connections.answer", "is not", null)
        .where((inner) => inner.not(providerIsOff)),
    ),
  ]);

/**
 * Applies the retention policy to the parcels' effective delivered state and time. Every parcel it
 * archives fires `parcel.archived` and every one it deletes `parcel.deleted`, in one transaction;
 * the caller notifies the event bus.
 */
export async function applyRetention(
  db: Kysely<Database>,
  clock: Clock,
  policy: RetentionPolicy,
  presentation: Presentation = RAW_PRESENTATION,
): Promise<RetentionResult> {
  const now = clock.now().getTime();
  const iso = (daysAgo: number): string => new Date(now - daysAgo * DAY_MS).toISOString();
  return db.transaction().execute(async (trx) => {
    const delivered = await trx
      .selectFrom("parcels")
      .select("id")
      .where("archived_at", "is", null)
      .where(deliveredBefore(iso(policy.archiveAfterDays)))
      .execute();
    const archived = await archive(
      trx,
      clock,
      presentation,
      delivered.map((row) => row.id),
    );
    const lost =
      policy.notFoundArchiveDays <= 0
        ? []
        : await trx
            .selectFrom("parcels")
            .select("id")
            .where("delivered", "=", 0)
            .where("archived_at", "is", null)
            .where("manual_status", "is", null)
            .where("lookup_state", "=", "not_found")
            .where("lookup_since", "<", iso(policy.notFoundArchiveDays))
            .where(stillAsked)
            .execute();
    // Marked, so a later report that the parcel moves brings it back (AU-1-15).
    const notFoundArchived = await archive(
      trx,
      clock,
      presentation,
      lost.map((row) => row.id),
      NOT_FOUND_ARCHIVE,
    );
    // Deleting is the owner's choice: with deleteAfterDays 0 nothing is ever deleted on its own.
    if (policy.deleteAfterDays === 0) {
      return { archived, notFoundArchived, deleted: 0, rawDropped: 0 };
    }
    const expired = await trx
      .selectFrom("parcels")
      .select("id")
      .where("archived_at", "<", iso(policy.deleteAfterDays))
      // Only what is over: delivered (by the carrier or the owner), or archived for a reason
      // (not found, not a shipment). A parcel still on its way is never deleted (AU-1-15).
      .where((eb) =>
        eb.or([
          eb("delivered", "=", 1),
          eb("manual_status", "=", "delivered"),
          eb("archive_reason", "is not", null),
        ]),
      )
      // Imported history was fetched on purpose, to keep: it is deleted only by hand.
      .where("imported_at", "is", null)
      .execute();
    const deleted = await deleteParcels(
      trx,
      clock,
      presentation,
      expired.map((row) => row.id),
    );
    const rawDropped = await trx
      .deleteFrom("parcel_raw")
      .where("parcel_id", "in", (eb) =>
        eb
          .selectFrom("parcels")
          .select("id")
          .where(deliveredBefore(iso(policy.rawAfterDays))),
      )
      .executeTakeFirst();
    return {
      archived,
      notFoundArchived,
      deleted,
      rawDropped: Number(rawDropped.numDeletedRows),
    };
  });
}
