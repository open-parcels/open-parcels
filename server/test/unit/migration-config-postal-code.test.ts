import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

it("renames every connection's postcode setting to postalCode (0051)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0051");
    const at = "2026-12-09T00:00:00.000Z";
    // Made-up postcodes.
    const connections = [
      ["c-old", "evri", '{"postcode":"AB1 2CD","other":1}'],
      ["c-both", "gls", '{"postcode":"10115","postalCode":"55120","country":"DE"}'],
      ["c-new", "dynalogic", '{"postalCode":"1234AB"}'],
      ["c-none", "dhl", "{}"],
      ["c-broken", "custom_post", "not json"],
      ["c-list", "custom_post", "[1,2]"],
    ];
    for (const [id, provider, config] of connections) {
      await sql`insert into connections (id, provider, kind, label, config, state, created_at, updated_at)
        values (${id}, ${provider}, 'tracking', ${id}, ${config}, 'ok', ${at}, ${at})`.execute(db);
    }
    expect(await migrateToLatest(db)).toEqual([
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
      .selectFrom("connections")
      .select(["id", "config"])
      .orderBy("id")
      .execute();
    const configs = Object.fromEntries(rows.map((row) => [row.id, row.config]));
    expect(JSON.parse(configs["c-old"] ?? "")).toEqual({ postalCode: "AB1 2CD", other: 1 });
    expect(JSON.parse(configs["c-both"] ?? "")).toEqual({ postalCode: "55120", country: "DE" });
    expect(JSON.parse(configs["c-new"] ?? "")).toEqual({ postalCode: "1234AB" });
    expect(configs["c-none"]).toBe("{}");
    expect(configs["c-broken"]).toBe("not json");
    expect(configs["c-list"]).toBe("[1,2]");
  } finally {
    await db.destroy();
  }
});
