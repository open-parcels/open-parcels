import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";

/**
 * Parcel status changes join the timeline (`kind = 'status'`, owner's decision 2026-12-04): the
 * live tracker stops reading a courier map after 8 hours out for delivery, counted from here.
 * SQLite cannot change a check constraint, so the table is rebuilt. Only parcels out for delivery
 * now get a first entry, dated now: earlier status changes were never kept, and the 8 hours of
 * those start with this upgrade.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await inTransaction(db, async () => {
    await sql`
      create table timeline_entries_rebuild (
        id integer primary key autoincrement,
        parcel_id text references parcels (id) on delete cascade,
        order_id text references orders (id) on delete cascade,
        return_id text references returns (id) on delete cascade,
        at text not null,
        kind text not null check (kind in ('status', 'order', 'live', 'return', 'refund')),
        value text not null,
        stops_away integer,
        message text,
        latitude real,
        longitude real
      )
    `.execute(db);
    await sql`
      insert into timeline_entries_rebuild
      select id, parcel_id, order_id, return_id, at, kind, value, stops_away, message, latitude,
        longitude
      from timeline_entries
    `.execute(db);
    await sql`drop table timeline_entries`.execute(db);
    await sql`alter table timeline_entries_rebuild rename to timeline_entries`.execute(db);
    await sql`create index timeline_entries_parcel on timeline_entries (parcel_id, at)`.execute(db);
    await sql`create index timeline_entries_order on timeline_entries (order_id, at)`.execute(db);
    await sql`create index timeline_entries_return on timeline_entries (return_id)`.execute(db);
    await sql`
      insert into timeline_entries (parcel_id, at, kind, value)
      select id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'status', 'out_for_delivery'
      from parcels
      where coalesce(manual_status, status) = 'out_for_delivery' and delivered = 0
        and archived_at is null and removed_at is null
    `.execute(db);
  });
}
