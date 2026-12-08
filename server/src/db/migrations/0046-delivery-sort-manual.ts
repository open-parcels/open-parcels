import { sql, type Kysely } from "kysely";

/**
 * A parcel marked delivered by hand has no carrier's delivery time; the list shows and sorts it by
 * when it was marked (`manual_at`). The delivery column's index of 0045 follows; its expression is
 * the list query's `DELIVERY_KEY`, word for word.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists parcels_delivery_desc`.execute(db);
  await sql`
    create index parcels_delivery_desc on parcels (
      ((case when (case when manual_status is null then delivered else manual_status = 'delivered' end) = 1 then coalesce(delivered_at, manual_at) else coalesce(expected_from, expected_to) end) is null),
      (case when (case when manual_status is null then delivered else manual_status = 'delivered' end) = 1 then coalesce(delivered_at, manual_at) else coalesce(expected_from, expected_to) end) desc,
      updated_at desc,
      id
    )
  `.execute(db);
}
