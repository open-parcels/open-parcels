import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

it("adds ask_now: links stored before start without it, new links start with it (0054)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0054");
    const at = "2026-12-13T00:00:00.000Z";
    await sql`insert into connections (id, provider, kind, label, config, state, created_at, updated_at)
      values ('c-track', 'alpha', 'tracking', 'Alpha', '{}', 'ok', ${at}, ${at})`.execute(db);
    for (const id of ["p-old", "p-new"]) {
      // Made-up numbers.
      await sql`insert into parcels (id, carrier, tracking_number, direction, status,
          first_seen_at, last_seen_at, updated_at)
        values (${id}, 'alpha', ${id.toUpperCase()}, 'receiving', 'in_transit', ${at}, ${at},
          ${at})`.execute(db);
    }
    await sql`insert into parcel_connections (parcel_id, connection_id, role, last_seen_at)
      values ('p-old', 'c-track', 'primary', ${at})`.execute(db);
    expect(await migrateToLatest(db)).toEqual([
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
    await sql`insert into parcel_connections (parcel_id, connection_id, role, last_seen_at)
      values ('p-new', 'c-track', 'primary', ${at})`.execute(db);
    const rows = await db
      .selectFrom("parcel_connections")
      .select(["parcel_id", "ask_now"])
      .orderBy("parcel_id")
      .execute();
    expect(rows).toEqual([
      { parcel_id: "p-new", ask_now: 1 },
      { parcel_id: "p-old", ask_now: 0 },
    ]);
  } finally {
    await db.destroy();
  }
});
