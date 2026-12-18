import type { Kysely } from "kysely";
import { inTransaction } from "../atomic.js";

/**
 * API token expiry times are compared with the clock as text, so they must be UTC ISO strings.
 * Before, a time with an offset was stored as given (`-08:00` expired 8 hours early); each stored
 * one is rewritten in UTC (AU-1-22).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const typed = db as Kysely<{ api_tokens: { id: string; expires_at: string | null } }>;
  await inTransaction(db, async () => {
    const rows = await typed
      .selectFrom("api_tokens")
      .select(["id", "expires_at"])
      .where("expires_at", "is not", null)
      .execute();
    for (const row of rows) {
      if (row.expires_at === null) continue;
      const utc = new Date(row.expires_at).toISOString();
      if (utc === row.expires_at) continue;
      await typed
        .updateTable("api_tokens")
        .set({ expires_at: utc })
        .where("id", "=", row.id)
        .execute();
    }
  });
}
