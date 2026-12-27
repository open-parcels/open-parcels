import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "../db/schema.js";

class DryRunRollback extends Error {
  override readonly name = "DryRunRollback";
}

/**
 * Runs an import in one transaction, which holds the write lock from its start: the tools run next
 * to a live server (README), and one that read first and wrote later would fail as soon as the
 * server wrote in between (AU-1-85). A dry run does all of it and then rolls back, so it
 * validates everything and changes nothing.
 */
export async function inImportTransaction(
  db: Kysely<Database>,
  dryRun: boolean,
  work: (trx: Transaction<Database>) => Promise<void>,
): Promise<void> {
  try {
    await db.transaction().execute(async (trx) => {
      // Changes nothing, but as a write statement it takes the lock before anything is read.
      await sql`update settings set value = value where false`.execute(trx);
      await work(trx);
      if (dryRun) {
        throw new DryRunRollback("Dry run: rolling back.");
      }
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) {
      throw error;
    }
  }
}

/** A trimmed, non-empty string from imported data, or null. */
export function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
