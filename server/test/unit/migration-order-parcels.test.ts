import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

it("links each parcel to its order and to every order with a line in it (0039)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0039");
    const at = "2026-12-01T00:00:00.000Z";
    for (const id of ["o-1", "o-2"]) {
      await sql`insert into orders (id, shop, order_number, created_at, updated_at)
        values (${id}, 'amazon', ${id}, ${at}, ${at})`.execute(db);
    }
    await sql`insert into parcels (id, carrier, tracking_number, direction, status, label, order_id,
        first_seen_at, last_seen_at, updated_at)
      values ('p-1', 'amazon', 'SHARED1', 'receiving', 'in_transit', 'Kept', 'o-2', ${at}, ${at}, ${at})`.execute(
      db,
    );
    await sql`insert into items (parcel_id, position, title) values ('p-1', 0, 'Shaver')`.execute(
      db,
    );
    await sql`insert into order_items (order_id, position, title, parcel_id)
      values ('o-1', 0, 'Lamps', 'p-1')`.execute(db);

    expect(await migrateToLatest(db)).toEqual([
      "0039-order-parcels",
      "0040-courier-positions",
      "0041-carrier-themes",
      "0042-status-timeline",
      "0043-carrier-theme-switch",
      "0044-placeholder-delivery-photos",
      "0045-delivery-sort-index",
      "0046-delivery-sort-manual",
      "0047-order-return-sort-index",
      "0048-order-url",
      "0049-dhl-deutsche-post",
      "0050-old-order-status",
      "0051-config-postal-code",
      "0052-push-endpoints",
      "0053-parcel-sources",
      "0054-ask-now",
      "0055-connection-reach",
      "0056-token-expiry-utc",
      "0057-live-stops-more",
      "0058-number-index",
      "0059-stored-times-and-raw",
      "0060-foreign-key-indexes",
      "0061-inbox-labels",
      "0062-ha-adopted-markers",
      "0063-raw-personal-keys",
    ]);

    const links = await db.selectFrom("order_parcels").selectAll().orderBy("order_id").execute();
    expect(links).toEqual([
      { order_id: "o-1", parcel_id: "p-1" },
      { order_id: "o-2", parcel_id: "p-1" },
    ]);
    const item = await db.selectFrom("items").select(["title", "order_id"]).execute();
    expect(item).toEqual([{ title: "Shaver", order_id: "o-2" }]);
    const parcel = await db.selectFrom("parcels").selectAll().executeTakeFirstOrThrow();
    expect(parcel).toMatchObject({ id: "p-1", label: "Kept", status: "in_transit" });
    expect(parcel).not.toHaveProperty("order_id");
    expect((await sql`pragma foreign_key_check`.execute(db)).rows).toEqual([]);
    // Deleting the parcel still takes its links with it.
    await db.deleteFrom("parcels").execute();
    expect(await db.selectFrom("order_parcels").selectAll().execute()).toEqual([]);
  } finally {
    await db.destroy();
  }
});
