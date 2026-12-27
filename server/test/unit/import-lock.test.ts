import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import SQLite from "better-sqlite3";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { inImportTransaction } from "../../src/migrate/shared.js";

it("holds the write lock from its start, so a live server cannot write in between (AU-1-85)", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "open-parcels-import-"));
  const file = path.join(dir, "db.sqlite");
  const { db } = openDatabase(file);
  const server = new SQLite(file, { timeout: 0 });
  const write = () =>
    server.prepare("insert into settings (key, value, updated_at) values ('s', '1', 't')").run();
  try {
    await migrateToLatest(db);
    await inImportTransaction(db, false, async (trx) => {
      await trx.selectFrom("settings").select("key").execute();
      expect(write).toThrow(/locked/);
      await trx
        .insertInto("settings")
        .values({ key: "imported", value: "1", updated_at: "t" })
        .execute();
    });
    expect(write().changes).toBe(1);
  } finally {
    server.close();
    await db.destroy();
    rmSync(dir, { recursive: true, force: true });
  }
});
