import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

it("drops personal data under carriers' own key names from stored payloads (0063)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0063");
    const at = "2026-12-27T00:00:00.000Z";
    await sql`insert into connections (id, provider, kind, label, config, state, created_at, updated_at)
      values ('c', 'alpha', 'account', 'Alpha', '{}', 'ok', ${at}, ${at})`.execute(db);
    // Made-up parcels and payloads.
    const payloads = {
      one: JSON.stringify({ status: "ok", versender: { name: "Example" }, isShipperPlz: true }),
      two: "not json",
    };
    for (const [id, payload] of Object.entries(payloads)) {
      await sql`insert into parcels (id, carrier, tracking_number, direction, status,
          first_seen_at, last_seen_at, updated_at)
        values (${id}, 'alpha', ${`TEST${id}`}, 'receiving', 'in_transit', ${at}, ${at}, ${at})`.execute(
        db,
      );
      await sql`insert into parcel_raw (parcel_id, connection_id, fetched_at, payload)
        values (${id}, 'c', ${at}, ${payload})`.execute(db);
    }
    expect(await migrateToLatest(db)).toEqual(["0063-raw-personal-keys"]);
    const rows = await db
      .selectFrom("parcel_raw")
      .select(["parcel_id", "payload"])
      .orderBy("parcel_id")
      .execute();
    expect(rows).toEqual([
      { parcel_id: "one", payload: JSON.stringify({ status: "ok", isShipperPlz: true }) },
      { parcel_id: "two", payload: "not json" },
    ]);
  } finally {
    await db.destroy();
  }
});
