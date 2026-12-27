import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

it("forgets mappings onto keyless tracking connections only (0062)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0062");
    const at = "2026-12-27T00:00:00.000Z";
    await sql`insert into connections (id, provider, kind, label, config, state, created_at, updated_at)
      values ('c-keyless', 'alpha', 'tracking', 'Alpha', '{}', 'ok', ${at}, ${at}),
        ('c-account', 'alpha', 'account', 'Alpha', '{}', 'ok', ${at}, ${at})`.execute(db);
    const marker = (connectionId: string, adopted: boolean) =>
      JSON.stringify({ connectionId, credentials: "", ...(adopted ? { adopted } : {}) });
    const values = {
      "ha_import:account": marker("c-account", true),
      "ha_import:broken": "not json",
      "ha_import:keyless": marker("c-keyless", true),
      "ha_import:own": marker("c-keyless", false),
    };
    await db
      .insertInto("settings")
      .values(Object.entries(values).map(([key, value]) => ({ key, value, updated_at: at })))
      .execute();
    expect(await migrateToLatest(db)).toEqual([
      "0062-ha-adopted-markers",
      "0063-raw-personal-keys",
    ]);
    const left = await db
      .selectFrom("settings")
      .select("key")
      .where("key", "like", "ha_import:%")
      .orderBy("key")
      .execute();
    expect(left.map((row) => row.key)).toEqual([
      "ha_import:account",
      "ha_import:broken",
      "ha_import:own",
    ]);
  } finally {
    await db.destroy();
  }
});
