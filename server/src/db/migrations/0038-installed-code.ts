import { sql, type Kysely } from "kysely";

/**
 * Installed code: its SHA-256, the version before it (to go back to), and why the registry's
 * blocklist switched it off.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  for (const column of ["digest", "previous_version", "previous_commit", "blocked"]) {
    await sql`alter table installs add column ${sql.ref(column)} text`.execute(db);
  }
}
