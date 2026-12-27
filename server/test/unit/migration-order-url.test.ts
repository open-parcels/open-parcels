import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

it("gives Amazon orders the order page of their connection's storefront (0048)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0048");
    const at = "2026-12-01T00:00:00.000Z";
    const connections = [
      ["c-uk", "amazon", '{"storefront":"amazon.co.uk"}'],
      ["c-de", "amazon", '{"storefront":"amazon.de"}'],
      // Not a storefront domain: never put into an address.
      ["c-odd", "amazon", '{"storefront":"evil.example/x"}'],
      ["c-demo", "demo_shop", "{}"],
    ];
    for (const [id, provider, config] of connections) {
      await sql`insert into connections (id, provider, kind, label, config, state, created_at, updated_at)
        values (${id}, ${provider}, 'shop', ${id}, ${config}, 'ok', ${at}, ${at})`.execute(db);
    }
    // Made-up order numbers.
    const orders = [
      ["o-listed", "amazon", "100-0000001-0000001"],
      ["o-parcel", "amazon", "100-0000002-0000002"],
      ["o-odd", "amazon", "100-0000003-0000003"],
      ["o-none", "amazon", "100-0000004-0000004"],
      ["o-demo", "demo_shop", "DEMO-1"],
    ];
    for (const [id, shop, number] of orders) {
      await sql`insert into orders (id, shop, order_number, created_at, updated_at)
        values (${id}, ${shop}, ${number}, ${at}, ${at})`.execute(db);
    }
    await sql`insert into order_connections (order_id, connection_id)
      values ('o-listed', 'c-uk'), ('o-odd', 'c-odd'), ('o-demo', 'c-demo')`.execute(db);
    await sql`insert into parcels (id, carrier, tracking_number, direction, status,
        first_seen_at, last_seen_at, updated_at)
      values ('p-1', 'amazon', 'TEST0001', 'receiving', 'in_transit', ${at}, ${at}, ${at})`.execute(
      db,
    );
    await sql`insert into order_parcels (order_id, parcel_id) values ('o-parcel', 'p-1')`.execute(
      db,
    );
    await sql`insert into parcel_connections (parcel_id, connection_id, role, last_seen_at)
      values ('p-1', 'c-de', 'primary', ${at})`.execute(db);

    expect(await migrateToLatest(db)).toEqual([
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
    const rows = await db.selectFrom("orders").select(["id", "url"]).orderBy("id").execute();
    expect(rows).toEqual([
      { id: "o-demo", url: null },
      {
        id: "o-listed",
        url: "https://www.amazon.co.uk/your-orders/order-details?orderID=100-0000001-0000001",
      },
      { id: "o-none", url: null },
      { id: "o-odd", url: null },
      {
        id: "o-parcel",
        url: "https://www.amazon.de/your-orders/order-details?orderID=100-0000002-0000002",
      },
    ]);
  } finally {
    await db.destroy();
  }
});
