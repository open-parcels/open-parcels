import { sql, type Kysely } from "kysely";

/** Carrier themes come with their carrier now: the ones installed by hand are no installs any more. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`delete from installs where kind = 'theme' and id like 'carrier\\_%' escape '\\'`.execute(
    db,
  );
}
