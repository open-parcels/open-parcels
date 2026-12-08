import { sql, type Kysely } from "kysely";

/**
 * The order table's return-deadline column, soonest first, as the list query sorts it
 * (`list-query.ts`): orders without a deadline last, ties newest placed first, then by id.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create index orders_return_until on orders (
      (return_until is null),
      return_until,
      coalesce(placed_at, created_at) desc,
      id
    )
  `.execute(db);
}
