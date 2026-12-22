import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import { inTransaction } from "./atomic.js";

export type MigrationSet = Readonly<Record<string, Migration>>;

class MigrationError extends Error {
  override readonly name = "MigrationError";
}

/**
 * Migrations that rebuild a table other tables point at. SQLite ignores `pragma foreign_keys`
 * inside a transaction, so it is switched off around their transaction (dropping the old table
 * would otherwise cascade into every row that points at it), and the keys are checked before the
 * commit instead.
 */
const FOREIGN_KEYS_OFF: ReadonlySet<string> = new Set([
  "0009-idle-source-state",
  "0019-glossary-names",
  "0039-order-parcels",
]);

/** The bookkeeping table, the one Kysely's migrator kept, so existing databases carry on. */
async function appliedNames<DB>(db: Kysely<DB>): Promise<Set<string>> {
  await sql`
    create table if not exists kysely_migration (
      name varchar(255) not null primary key,
      timestamp varchar(255) not null
    )
  `.execute(db);
  const rows = await sql<{ name: string }>`select name from kysely_migration`.execute(db);
  return new Set(rows.rows.map((row) => row.name));
}

/** How many of `migrations` are applied and how many are still pending. */
export async function migrationState<DB>(
  db: Kysely<DB>,
  migrations: MigrationSet,
): Promise<{ readonly pending: number; readonly applied: number }> {
  const applied = await appliedNames(db);
  const known = Object.keys(migrations).filter((name) => applied.has(name)).length;
  return { pending: Object.keys(migrations).length - known, applied: known };
}

async function runOne<DB>(db: Kysely<DB>, name: string, migration: Migration): Promise<void> {
  const keysOff = FOREIGN_KEYS_OFF.has(name);
  if (keysOff) await sql`pragma foreign_keys = off`.execute(db);
  try {
    await inTransaction(db, async () => {
      await migration.up(db);
      if (keysOff) {
        const broken = await sql`pragma foreign_key_check`.execute(db);
        if (broken.rows.length > 0) throw new Error(`${name} left dangling foreign keys`);
      }
      await sql`
        insert into kysely_migration (name, timestamp) values (${name}, ${new Date().toISOString()})
      `.execute(db);
    });
  } finally {
    if (keysOff) await sql`pragma foreign_keys = on`.execute(db);
  }
}

/**
 * Applies the pending migrations in name order, each with its bookkeeping row in one transaction
 * (AU-1-30): a crash at any point leaves it either fully applied and recorded or not at all, so
 * the next start repeats it cleanly. Refuses a database migrated by a newer version. Returns the
 * names that ran.
 */
export async function runMigrations<DB>(
  db: Kysely<DB>,
  migrations: MigrationSet,
): Promise<string[]> {
  const applied = await appliedNames(db);
  const unknown = [...applied].find((name) => migrations[name] === undefined);
  if (unknown !== undefined) {
    throw new MigrationError(`The database has migration ${unknown}, which this version lacks.`);
  }
  const ran: string[] = [];
  for (const name of Object.keys(migrations).sort()) {
    const migration = migrations[name];
    if (migration === undefined || applied.has(name)) continue;
    try {
      await runOne(db, name, migration);
    } catch (error) {
      throw new MigrationError(`Database migration ${name} failed.`, { cause: error });
    }
    ran.push(name);
  }
  return ran;
}
