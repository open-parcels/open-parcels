import { sql, type Kysely } from "kysely";

/**
 * Forgets which keyless tracking connections Home Assistant entries were mapped onto: older
 * versions matched on the provider alone, so an entry may point at one with other settings
 * (AU-1-87). The next import maps each entry again, by provider and settings, or gives it a
 * connection of its own. Markers of connections with a sign-in stay: migration 0032 made those
 * from the importer's own, and without them a re-run would add the connection a second time.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // `case` guards the extraction: json_extract fails on damaged JSON.
  await sql`delete from settings
    where key like 'ha_import:%'
      and case when json_valid(value) then json_extract(value, '$.adopted') end = 1
      and case when json_valid(value) then json_extract(value, '$.connectionId') end in (
        select id from connections where kind = 'tracking' and secret_blob is null
      )`.execute(db);
}
