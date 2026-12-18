import type { Kysely } from "kysely";

/**
 * Far away some carriers give only a lower bound for the stops left (DHL: "more than 10 stops").
 * `stops_more` = 1 says `stops_away` is that bound, on the live state and on the live timeline
 * entries (owner's decision 2026-12-18), so clients can say "more than N" and predictions skip it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of ["live_state", "timeline_entries"]) {
    await db.schema
      .alterTable(table)
      .addColumn("stops_more", "integer", (column) => column.notNull().defaultTo(0))
      .execute();
  }
}
