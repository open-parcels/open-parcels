import {
  sql,
  type AliasedExpression,
  type ExpressionBuilder,
  type OnConflictBuilder,
  type OnConflictDatabase,
  type OnConflictTables,
  type OnConflictUpdateBuilder,
  type Transaction,
} from "kysely";
import type { Clock } from "../clock.js";
import type { Database, ParcelRow } from "../db/schema.js";
import { appendEvent } from "../events/bus.js";
import { parcelEventPayload } from "../events/payload.js";
import { ParcelRepository, type Presentation } from "../parcels/repository.js";

type Trx = Transaction<Database>;

/** Every column of a parcel's link, for copying links onto another parcel or connection. */
export const LINK_COLUMNS = [
  "parcel_id",
  "connection_id",
  "external_ref",
  "role",
  "last_seen_at",
  "missing_since",
  "read_by",
  "ignored",
  "answer",
  "answered_at",
  "misses",
  "next_ask_at",
  "rank",
  "ask_now",
] as const;

/** The links' columns in {@link LINK_COLUMNS} order, `values` in place of the stored ones. */
export function copiedLinks(
  eb: ExpressionBuilder<Database, "parcel_connections">,
  values: Partial<Record<(typeof LINK_COLUMNS)[number], string>>,
): AliasedExpression<unknown, (typeof LINK_COLUMNS)[number]>[] {
  return LINK_COLUMNS.map((column) => {
    const value = values[column];
    return value === undefined ? eb.ref(column).as(column) : eb.val(value).as(column);
  });
}

/** A link copied onto one that is already there: a source unticked on either stays unticked. */
export function keepUnticked(
  oc: OnConflictBuilder<Database, "parcel_connections">,
): OnConflictUpdateBuilder<
  OnConflictDatabase<Database, "parcel_connections">,
  OnConflictTables<"parcel_connections">
> {
  return oc.columns(["parcel_id", "connection_id"]).doUpdateSet((eb) => ({
    ignored: sql<number>`max(${eb.ref("parcel_connections.ignored")}, ${eb.ref("excluded.ignored")})`,
  }));
}

export interface FoldOptions {
  /** The role the duplicate's links take on the target; kept as they were when absent. */
  readonly linkRole?: "handoff";
}

/**
 * Folds `duplicate` into `target`: history, links, the latest raw payload per connection and, where
 * the target has none, items move over, skipping what the target already has. What the user or a
 * shop knew about the duplicate (label, order, manual status and how long it holds) is kept where
 * the target has nothing. The duplicate is then deleted, with `parcel.deleted` naming the target.
 */
export async function foldParcel(
  trx: Trx,
  { clock, presentation }: { readonly clock: Clock; readonly presentation: Presentation },
  duplicate: ParcelRow,
  target: ParcelRow,
  options: FoldOptions = {},
): Promise<void> {
  await trx
    .insertInto("parcel_events")
    .columns([
      "parcel_id",
      "connection_id",
      "at",
      "status",
      "raw_status",
      "location_text",
      "latitude",
      "longitude",
      "geocoded",
      "fingerprint",
    ])
    .expression((eb) =>
      eb
        .selectFrom("parcel_events")
        .select([
          eb.val(target.id).as("parcel_id"),
          "connection_id",
          "at",
          "status",
          "raw_status",
          "location_text",
          "latitude",
          "longitude",
          "geocoded",
          "fingerprint",
        ])
        .where("parcel_id", "=", duplicate.id),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();
  await trx
    .insertInto("parcel_connections")
    .columns(LINK_COLUMNS)
    .expression((eb) =>
      eb
        .selectFrom("parcel_connections")
        .select((inner) =>
          copiedLinks(inner, {
            parcel_id: target.id,
            ...(options.linkRole === undefined ? {} : { role: options.linkRole }),
          }),
        )
        .where("parcel_id", "=", duplicate.id),
    )
    .onConflict(keepUnticked)
    .execute();
  await trx
    .insertInto("parcel_raw")
    .columns(["parcel_id", "connection_id", "fetched_at", "payload"])
    .expression((eb) =>
      eb
        .selectFrom("parcel_raw")
        .select([eb.val(target.id).as("parcel_id"), "connection_id", "fetched_at", "payload"])
        .where("parcel_id", "=", duplicate.id),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();
  await trx
    .updateTable("timeline_entries")
    .set({ parcel_id: target.id })
    .where("parcel_id", "=", duplicate.id)
    .execute();
  await trx
    .updateTable("courier_positions")
    .set({ parcel_id: target.id })
    .where("parcel_id", "=", duplicate.id)
    .execute();
  await trx
    .insertInto("order_parcels")
    .columns(["order_id", "parcel_id"])
    .expression((eb) =>
      eb
        .selectFrom("order_parcels")
        .select(["order_id", eb.val(target.id).as("parcel_id")])
        .where("parcel_id", "=", duplicate.id),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();
  // The target's own lists win, order by order; what only the duplicate knew moves over.
  const known = await trx
    .selectFrom("items")
    .select("order_id")
    .distinct()
    .where("parcel_id", "=", target.id)
    .execute();
  const orders = known.flatMap((row) => row.order_id ?? []);
  // Returns too: their parcel would be cleared (`on delete set null`) for good (AU-1-63).
  await trx
    .updateTable("returns")
    .set({ parcel_id: target.id })
    .where("parcel_id", "=", duplicate.id)
    .execute();
  await trx
    .updateTable("items")
    .set({ parcel_id: target.id })
    .where("parcel_id", "=", duplicate.id)
    .where((eb) =>
      known.length === 0
        ? eb.lit(true)
        : eb.and([
            eb("order_id", "is not", null),
            ...(orders.length === 0 ? [] : [eb("order_id", "not in", orders)]),
          ]),
    )
    .execute();
  const manualFromTarget = target.manual_status !== null;
  await trx
    .updateTable("parcels")
    .set({
      label: target.label ?? duplicate.label,
      delivery_photo_ref: target.delivery_photo_ref ?? duplicate.delivery_photo_ref,
      manual_status: manualFromTarget ? target.manual_status : duplicate.manual_status,
      manual_at: manualFromTarget ? target.manual_at : duplicate.manual_at,
    })
    .where("id", "=", target.id)
    .execute();
  // The order's lines that were in the duplicate are in the target now (deleting the duplicate
  // would otherwise leave them in no parcel).
  await trx
    .updateTable("order_items")
    .set({ parcel_id: target.id })
    .where("parcel_id", "=", duplicate.id)
    .execute();
  const gone = await new ParcelRepository(trx, presentation).get(duplicate.id);
  await trx.deleteFrom("parcels").where("id", "=", duplicate.id).execute();
  if (gone !== undefined) {
    await appendEvent(trx, clock, {
      type: "parcel.deleted",
      parcelId: duplicate.id,
      payload: { ...parcelEventPayload({ ...gone, history: [] }), merged_into: target.id },
    });
  }
}
