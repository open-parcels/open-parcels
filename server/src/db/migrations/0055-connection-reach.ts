import type { Kysely } from "kysely";
import { inTransaction } from "../atomic.js";
import { createSyncTriggers } from "../sync-triggers.js";

/**
 * Connection state flips other than disabling or enabling no longer mark everything the
 * connection reported for sync: clients downloaded all of it again on every ok/error/idle change
 * (AU-1-7). The triggers are created again with the narrower condition.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await inTransaction(db, async () => {
    await createSyncTriggers(db);
  });
}
