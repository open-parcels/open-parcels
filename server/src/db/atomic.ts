import { sql, type Kysely } from "kysely";

/**
 * Runs `work` all or nothing. A savepoint, so it nests: inside the migration runner's
 * transaction (`migrate.ts`) it is part of it, outside it starts one of its own.
 */
export async function inTransaction<DB>(db: Kysely<DB>, work: () => Promise<void>): Promise<void> {
  await sql`savepoint atomic`.execute(db);
  try {
    await work();
    await sql`release atomic`.execute(db);
  } catch (error) {
    await sql`rollback to atomic`.execute(db);
    await sql`release atomic`.execute(db);
    throw error;
  }
}
