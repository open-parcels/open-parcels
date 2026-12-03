import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";
import { createSyncTriggers } from "../sync-triggers.js";

const ORDER_COLUMN = /"order_id" text references "orders" \("id"\) on delete set null,\s*/i;

/** The table's own columns, for copying it into its rebuilt self. */
async function columnsOf(db: Kysely<unknown>, table: string): Promise<string[]> {
  const rows = await sql<{ name: string }>`select name from pragma_table_info(${table})`.execute(
    db,
  );
  return rows.rows.map((row) => row.name);
}

/**
 * Parcels and orders are linked many-to-many: a shop ships several orders in one parcel (Amazon's
 * "2 orders in this shipment"), as it ships one order in several. `order_parcels` replaces
 * `parcels.order_id`, and every item in a parcel names the order it came from.
 *
 * The table is rebuilt from its own stored definition (SQLite cannot drop a column that references
 * another table); foreign keys are off meanwhile, as dropping `parcels` would cascade.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const stored = await sql<{ sql: string }>`
    select sql from sqlite_master where type = 'table' and name = 'parcels'
  `.execute(db);
  const definition = stored.rows[0]?.sql ?? "";
  if (!ORDER_COLUMN.test(definition)) {
    throw new Error("the parcels table does not have the expected order_id column");
  }
  const rebuilt = definition
    .replace(ORDER_COLUMN, "")
    .replace(/^create table "?parcels"?/i, 'create table "parcels_rebuild"');
  const existing = await sql<{ sql: string }>`
    select sql from sqlite_master where type = 'index' and tbl_name = 'parcels' and sql is not null
  `.execute(db);
  const indexes = existing.rows
    .map((row) => row.sql)
    .filter((index) => !index.includes("order_id"));
  const columns = (await columnsOf(db, "parcels"))
    .filter((name) => name !== "order_id")
    .map((name) => `"${name}"`)
    .join(", ");

  await sql`pragma foreign_keys = off`.execute(db);
  try {
    await inTransaction(db, async () => {
      await sql`
        create table order_parcels (
          order_id text not null references orders (id) on delete cascade,
          parcel_id text not null references parcels (id) on delete cascade,
          primary key (order_id, parcel_id)
        ) without rowid
      `.execute(db);
      await sql`create index order_parcels_parcel on order_parcels (parcel_id)`.execute(db);
      await sql`
        insert into order_parcels (order_id, parcel_id)
        select order_id, id from parcels where order_id is not null
        union
        select order_id, parcel_id from order_items where parcel_id is not null
      `.execute(db);
      await sql`
        alter table items add column order_id text references orders (id) on delete set null
      `.execute(db);
      await sql`
        update items set order_id = (select order_id from parcels where parcels.id = items.parcel_id)
      `.execute(db);

      await sql.raw(rebuilt).execute(db);
      await sql
        .raw(`insert into parcels_rebuild (${columns}) select ${columns} from parcels`)
        .execute(db);
      await sql`drop table parcels`.execute(db);
      await sql`alter table parcels_rebuild rename to parcels`.execute(db);
      for (const index of indexes) await sql.raw(index).execute(db);
      await createSyncTriggers(db);
      // Every parcel reads differently now (`orders` instead of `order`): clients fetch them again.
      await sql`delete from sync_changes where entity = 'parcel' and deleted = 0`.execute(db);
      await sql`
        insert into sync_changes (entity, entity_id, deleted, changed_at)
        select 'parcel', id, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') from parcels
      `.execute(db);
      const broken = await sql`pragma foreign_key_check`.execute(db);
      if (broken.rows.length > 0) {
        throw new Error("rebuilding parcels left dangling foreign keys");
      }
    });
  } finally {
    await sql`pragma foreign_keys = on`.execute(db);
  }
}
