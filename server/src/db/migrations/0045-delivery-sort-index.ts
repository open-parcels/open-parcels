import { sql, type Kysely } from "kysely";

/**
 * The delivery column sorts delivered parcels by when they arrived and the rest by when they are
 * expected, so its expression index follows (it replaces `parcels_expected_desc` of 0034). The
 * expression is the list query's `DELIVERY_KEY`, word for word.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists parcels_expected_desc`.execute(db);
  await sql`
    create index parcels_delivery_desc on parcels (
      ((case when (case when manual_status is null then delivered else manual_status = 'delivered' end) = 1 then delivered_at else coalesce(expected_from, expected_to) end) is null),
      (case when (case when manual_status is null then delivered else manual_status = 'delivered' end) = 1 then delivered_at else coalesce(expected_from, expected_to) end) desc,
      updated_at desc,
      id
    )
  `.execute(db);
}
