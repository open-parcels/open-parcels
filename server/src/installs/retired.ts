import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.js";

/** Set by migration 0049 when `dhl` was installed; it then moved to `dhl_deutsche_post`. */
export const DHL_INSTALLED_SETTING = "migration_0049_dhl_installed";

/** Official items that replaced a retired one (migration 0049), by the retired item. */
const SUCCESSORS: Readonly<Record<string, readonly string[]>> = {
  "provider/dhl": ["provider/dhl_deutsche_post", "theme/carrier_deutsche_post"],
};

/**
 * An uninstall stays respected across a rename: when the official set offered a retired item that
 * was not installed when its migration ran (the user uninstalled it), its successors count as
 * seeded too, so they are not installed. Adds them to `seeded`.
 */
export async function keepRetiredUninstalled(
  db: Kysely<Database>,
  seeded: Set<string>,
): Promise<void> {
  if (!Object.keys(SUCCESSORS).some((key) => seeded.has(key))) return;
  const installed = await sql<{ key: string }>`
    select key from settings where key = ${DHL_INSTALLED_SETTING}`.execute(db);
  if (installed.rows.length > 0) return;
  for (const [retired, successors] of Object.entries(SUCCESSORS)) {
    if (!seeded.has(retired)) continue;
    for (const key of successors) seeded.add(key);
  }
}
