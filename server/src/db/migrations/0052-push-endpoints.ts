import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";

/**
 * UnifiedPush endpoints of the apps (`PUT /api/v1/push/endpoints/{id}`): one row per app
 * installation, keyed by its random installation id. The server posts an empty "sync now" ping
 * to each when something changes. A row registered by a token login goes with that login: the
 * trigger removes it whenever the login row is deleted (log out, revoked, expired, a password
 * change), whichever code path deletes it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await inTransaction(db, async () => {
    await db.schema
      .createTable("push_endpoints")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("endpoint", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("login_id", "text")
      .addColumn("created_at", "text", (c) => c.notNull())
      .addColumn("updated_at", "text", (c) => c.notNull())
      .addColumn("last_ok_at", "text")
      .addColumn("failures", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .createIndex("push_endpoints_login")
      .on("push_endpoints")
      .column("login_id")
      .execute();
    await sql`
      create trigger push_endpoints_login_ended after delete on logins
      begin
        delete from push_endpoints where login_id = old.id;
      end
    `.execute(db);
  });
}
