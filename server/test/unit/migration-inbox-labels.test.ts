import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

it("renames only inboxes with an old default name (0061)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0061");
    const at = "2026-12-27T00:00:00.000Z";
    const config = JSON.stringify({ host: "imap.example.invalid" });
    const rows: [string, string, string][] = [
      ["bare", "mail", "Mailbox"],
      ["host", "mail", "Mailbox imap.example.invalid"],
      ["own", "mail", "Mailbox of mine"],
      ["other", "tracking", "Mailbox"],
    ];
    for (const [id, kind, label] of rows) {
      await sql`insert into connections (id, provider, kind, label, config, state, created_at, updated_at)
        values (${id}, 'alpha', ${kind}, ${label}, ${config}, 'ok', ${at}, ${at})`.execute(db);
    }
    expect(await migrateToLatest(db)).toEqual([
      "0061-inbox-labels",
      "0062-ha-adopted-markers",
      "0063-raw-personal-keys",
    ]);
    const labels = await db.selectFrom("connections").select(["id", "label"]).execute();
    expect(Object.fromEntries(labels.map((row) => [row.id, row.label]))).toEqual({
      bare: "Inbox (imap.example.invalid)",
      host: "Inbox (imap.example.invalid)",
      own: "Mailbox of mine",
      other: "Mailbox",
    });
  } finally {
    await db.destroy();
  }
});
