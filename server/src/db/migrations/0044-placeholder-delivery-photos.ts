import { sql, type Kysely } from "kysely";

/**
 * Amazon providers up to 1.0.19 kept the tracking page's lazy-load stand-in
 * (`x-locale/common/grey-pixel.gif`, a 1×1 GIF) as the delivery photo. Those references are
 * dropped so the next run keeps the real photo while its address is still valid; the stand-in
 * left in the photo cache is pruned with the rest.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    update parcels set delivery_photo_ref = null
    where delivery_photo_ref like '%/x-locale/common/%'
  `.execute(db);
}
