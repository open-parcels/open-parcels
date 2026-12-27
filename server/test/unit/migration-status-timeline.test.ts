import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

it("keeps the timeline and starts the 8 hours of parcels out for delivery now (0042)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0042");
    const at = "2026-12-01T00:00:00.000Z";
    const parcels = [
      ["p-out", "out_for_delivery", null],
      ["p-manual", "in_transit", "out_for_delivery"],
      ["p-transit", "in_transit", null],
    ] as const;
    for (const [id, status, manual] of parcels) {
      await sql`insert into parcels (id, carrier, tracking_number, direction, status, manual_status,
          first_seen_at, last_seen_at, updated_at)
        values (${id}, 'amazon', ${id}, 'receiving', ${status}, ${manual}, ${at}, ${at}, ${at})`.execute(
        db,
      );
    }
    await sql`insert into timeline_entries (parcel_id, at, kind, value, stops_away)
      values ('p-out', ${at}, 'live', 'en_route', 3)`.execute(db);

    expect(await migrateToLatest(db)).toEqual([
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

    const rows = await db
      .selectFrom("timeline_entries")
      .select(["parcel_id", "kind", "value", "stops_away"])
      .orderBy("id")
      .execute();
    expect(rows).toEqual([
      { parcel_id: "p-out", kind: "live", value: "en_route", stops_away: 3 },
      { parcel_id: "p-out", kind: "status", value: "out_for_delivery", stops_away: null },
      { parcel_id: "p-manual", kind: "status", value: "out_for_delivery", stops_away: null },
    ]);
    await sql`insert into timeline_entries (parcel_id, at, kind, value)
      values ('p-transit', ${at}, 'status', 'in_transit')`.execute(db);
    // Deleting a parcel still takes its entries with it.
    await db.deleteFrom("parcels").execute();
    expect(await db.selectFrom("timeline_entries").selectAll().execute()).toEqual([]);
  } finally {
    await db.destroy();
  }
});
