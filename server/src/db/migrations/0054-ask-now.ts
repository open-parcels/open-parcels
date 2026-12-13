import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";
import { createSyncTriggers } from "../sync-triggers.js";

/**
 * `parcel_connections.ask_now`: 1 while a tracking source must ask about the parcel on its next
 * run, whatever the provider's own recheck interval or the link's held-back `next_ask_at` says.
 * Set by "Check now" (every ticked source of the parcel) and a source's "ask now"; new links start
 * with it (the column's default), so a freshly linked number is asked at once even when the provider
 * asked it recently for another parcel. The runner hands the numbers to the provider as
 * `context.forced` and clears the flag once they were asked. Links stored before start without it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await inTransaction(db, async () => {
    await db.schema
      .alterTable("parcel_connections")
      .addColumn("ask_now", "integer", (c) => c.notNull().defaultTo(1))
      .execute();
    await sql`update parcel_connections set ask_now = 0`.execute(db);
    await createSyncTriggers(db);
  });
}
