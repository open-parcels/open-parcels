import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";
import { createSyncTriggers } from "../sync-triggers.js";

/**
 * Decision record 0008: every provider that accepts a parcel's number is one of its sources.
 *
 * `parcel_connections` gets, per link: `ignored` (the owner unticked the source on the parcel; it
 * is never asked about the parcel again, its earlier scans stay), the source's last `answer`
 * (`found`, `empty` or `not_found`) and when it came, `misses` in a row and `next_ask_at` (a
 * source that keeps not finding the parcel is asked less often), and `rank` (how well the
 * provider's `tracking.accepts` matched: 0 passed check, 1 specific format, 2 failed check,
 * 3 any number; the best source that found the parcel leads its merge).
 *
 * `source_checks` remembers for which number, and which set of installed providers, a parcel's
 * sources were last linked, so existing parcels gain their other sources on a later pass, and
 * again after a provider is installed or updated.
 *
 * Links stored before: the tracking links of a parcel that was found count as having found it, as
 * of its last lookup, so it stays found and led by them until they answer otherwise; the others
 * start without an answer. Ranking needs the installed providers, so the server ranks them at
 * startup (`rankUnrankedLinks`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await inTransaction(db, async () => {
    const add = (column: string, type: "integer" | "text", notNullDefault?: number) =>
      db.schema
        .alterTable("parcel_connections")
        .addColumn(column, type, (c) =>
          notNullDefault === undefined ? c : c.notNull().defaultTo(notNullDefault),
        )
        .execute();
    await add("ignored", "integer", 0);
    await add("answer", "text");
    await add("answered_at", "text");
    await add("misses", "integer", 0);
    await add("next_ask_at", "text");
    await add("rank", "integer");
    await sql`update parcel_connections
      set answer = 'found',
        answered_at = (select lookup_checked_at from parcels
          where parcels.id = parcel_connections.parcel_id)
      where connection_id in (select id from connections where kind = 'tracking')
        and parcel_id in (select id from parcels where lookup_state = 'found')`.execute(db);
    await db.schema
      .createTable("source_checks")
      .addColumn("parcel_id", "text", (c) =>
        c.primaryKey().references("parcels.id").onDelete("cascade"),
      )
      .addColumn("number", "text", (c) => c.notNull())
      .addColumn("registry", "text", (c) => c.notNull())
      .execute();
    await createSyncTriggers(db);
  });
}
