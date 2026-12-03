import type { Kysely } from "kysely";

/** The provider that read the email an inbox found a parcel in ("found in email by Amazon"). */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("parcel_connections").addColumn("read_by", "text").execute();
}
