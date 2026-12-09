import { sql, type Kysely } from "kysely";

/**
 * Old orders stop reading as "ordered" or "shipped" (TODO §0b, 2026-12-09).
 *
 * 1. Order statuses from before the reported-status words (`ordered`, `shipped`, `delivered`,
 *    `cancelled`, `refunded`) take the word they meant: `placed` and `confirmed` are `ordered`,
 *    `arriving` and `sent` are `shipped`, `unknown` is none. Any other status read as none, and a
 *    report without a status wiped it.
 * 2. An Amazon order placed over 90 days ago that is not delivered, cancelled or refunded and has
 *    no parcel still on its way is delivered: the rule the Amazon provider now applies to the
 *    orders it reports (`PRESUMED_DELIVERED_DAYS`). Amazon's list leaves many old lines at
 *    "Dispatched" for good, and the history import that would have said otherwise read only a
 *    year's first page. An order without a placed date is left alone.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const now = sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
  const words: readonly (readonly [string, string | null])[] = [
    ["placed", "ordered"],
    ["confirmed", "ordered"],
    ["arriving", "shipped"],
    ["sent", "shipped"],
    ["unknown", null],
  ];
  for (const [old, word] of words) {
    await sql`update orders set status = ${word}, updated_at = ${now}
      where status = ${old}`.execute(db);
  }
  await sql`
    update orders set status = 'delivered', updated_at = ${now}
    where shop = 'amazon' and deleted_at is null
      and placed_at is not null
      and placed_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days')
      and (status is null or status in ('ordered', 'shipped'))
      and not exists (
        select 1 from order_parcels
        join parcels on parcels.id = order_parcels.parcel_id
        where order_parcels.order_id = orders.id
          and parcels.delivered = 0 and parcels.removed_at is null
          and (parcels.manual_status is null or parcels.manual_status != 'delivered')
      )
  `.execute(db);
}
