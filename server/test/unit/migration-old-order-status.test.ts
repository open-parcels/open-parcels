import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

const DAY = 86_400_000;

it("gives old status words their meaning and old Amazon orders their delivery (0050)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0050");
    // The migration compares with the real clock.
    const at = new Date().toISOString();
    const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
    // Made-up order numbers.
    const orders: [string, string, string | null, string | null][] = [
      ["o-placed-old", "amazon", "placed", ago(365)],
      ["o-shipped-old", "amazon", "shipped", ago(330)],
      ["o-none-old", "amazon", null, ago(400)],
      ["o-unknown-old", "amazon", "unknown", ago(200)],
      ["o-arriving-new", "amazon", "arriving", ago(20)],
      ["o-shipped-new", "amazon", "shipped", ago(60)],
      ["o-cancelled-old", "amazon", "cancelled", ago(365)],
      ["o-open-parcel", "amazon", "shipped", ago(365)],
      ["o-undated", "amazon", "ordered", null],
      ["o-other-shop", "example-shop", "sent", ago(365)],
    ];
    for (const [id, shop, status, placed] of orders) {
      await sql`insert into orders (id, shop, order_number, status, placed_at, created_at, updated_at)
        values (${id}, ${shop}, ${id}, ${status}, ${placed}, ${at}, ${at})`.execute(db);
    }
    await sql`insert into parcels (id, carrier, tracking_number, direction, status, delivered,
        first_seen_at, last_seen_at, updated_at)
      values ('p-open', 'amazon', 'TEST0001', 'receiving', 'in_transit', 0, ${at}, ${at}, ${at})`.execute(
      db,
    );
    await sql`insert into order_parcels (order_id, parcel_id)
      values ('o-open-parcel', 'p-open')`.execute(db);

    expect(await migrateToLatest(db)).toEqual([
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
    const rows = await db.selectFrom("orders").select(["id", "status"]).orderBy("id").execute();
    expect(Object.fromEntries(rows.map((row) => [row.id, row.status]))).toEqual({
      "o-arriving-new": "shipped",
      "o-cancelled-old": "cancelled",
      "o-none-old": "delivered",
      // A parcel still on its way: the order follows it.
      "o-open-parcel": "shipped",
      "o-other-shop": "shipped",
      "o-placed-old": "delivered",
      "o-shipped-new": "shipped",
      "o-shipped-old": "delivered",
      "o-undated": "ordered",
      "o-unknown-old": "delivered",
    });
  } finally {
    await db.destroy();
  }
});
