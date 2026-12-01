import { sql, type Kysely } from "kysely";

/** Expression indexes for the high-latency list sorts measured on the Pi (docs/performance.md). */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create index if not exists parcels_expected_desc on parcels (
      (coalesce(expected_from, expected_to) is null),
      coalesce(expected_from, expected_to) desc,
      updated_at desc,
      id
    )
  `.execute(db);
  await sql`
    create index if not exists orders_placed_desc on orders (
      coalesce(placed_at, created_at) desc,
      id
    )
  `.execute(db);
}
