import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";

/**
 * One server-wide "Enable theme" switch per provider (owner's decision 2026-12-05): a provider's
 * carrier theme is in the theme menu exactly while it has a row here. Adding a connection of the
 * provider switches it on, deleting its last connection switches it off; in between the admin
 * decides. Triggers do both, so no writer of `connections` can forget it. A migration that
 * rebuilds `connections` must create the two triggers again.
 *
 * The providers whose themes the menu offered so far (those with a connection that is not
 * disabled) start switched on, so the menu does not change with this upgrade.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await inTransaction(db, async () => {
    await sql`create table carrier_themes (provider text primary key not null)`.execute(db);
    await sql`
      insert into carrier_themes (provider)
      select distinct provider from connections where state != 'disabled'
    `.execute(db);
    await sql`
      create trigger carrier_theme_on_connection_added after insert on connections
      begin
        insert or ignore into carrier_themes (provider) values (new.provider);
      end
    `.execute(db);
    await sql`
      create trigger carrier_theme_off_last_connection_deleted after delete on connections
      when not exists (select 1 from connections where provider = old.provider)
      begin
        delete from carrier_themes where provider = old.provider;
      end
    `.execute(db);
  });
}
