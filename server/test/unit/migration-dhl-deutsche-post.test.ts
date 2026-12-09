import { sql } from "kysely";
import { expect, it } from "vitest";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { migrateBefore } from "../helpers.js";

const AT = "2026-12-01T00:00:00.000Z";
/** Stands in for an encrypted blob; the migration must leave its bytes alone. */
const BLOB = Buffer.from("made-up encrypted sign-in data");

it("moves everything of dhl and deutsche_post to dhl_deutsche_post (0049)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0049");
    const connection = (id: string, provider: string, kind: string, config = "{}") =>
      sql`insert into connections (id, provider, kind, label, config, secret_blob, state,
          created_at, updated_at)
        values (${id}, ${provider}, ${kind}, ${id}, ${config}, ${BLOB}, 'ok', ${AT}, ${AT})`.execute(
        db,
      );
    await connection("c-account", "dhl", "account");
    await connection("c-letters", "deutsche_post", "tracking");
    await connection("c-hermes", "hermes", "tracking");
    await connection(
      "c-inbox",
      "imap",
      "mail",
      JSON.stringify({
        host: "imap.example.invalid",
        mutedProviders: ["dhl", "deutsche_post", "gls"],
      }),
    );
    const parcel = (id: string, carrier: string) =>
      sql`insert into parcels (id, carrier, tracking_number, direction, status, first_seen_at,
          last_seen_at, updated_at)
        values (${id}, ${carrier}, ${`TEST-${id}`}, 'receiving', 'in_transit', ${AT}, ${AT}, ${AT})`.execute(
        db,
      );
    await parcel("p-dhl", "dhl");
    await parcel("p-post", "deutsche_post");
    await parcel("p-gls", "gls");
    await sql`insert into orders (id, shop, order_number, created_at, updated_at)
      values ('o-1', 'amazon', 'TEST-1', ${AT}, ${AT})`.execute(db);
    await sql`insert into returns (id, order_id, status, carrier, created_at, updated_at)
      values ('r-1', 'o-1', 'open', 'dhl', ${AT}, ${AT}),
        ('r-2', 'o-1', 'open', 'hermes', ${AT}, ${AT})`.execute(db);
    await sql`insert into jobs (id, connection_id, provider, action, input, state, progress,
        created_at, updated_at)
      values ('j-1', 'c-account', 'dhl', 'import_history', '{}', 'done', '{}', ${AT}, ${AT})`.execute(
      db,
    );
    await sql`insert into unknown_vocab (provider, kind, key, first_seen_at, last_seen_at, count)
      values ('dhl', 'status_code', 'X1', '2026-11-01', '2026-11-05', 2),
        ('deutsche_post', 'status_code', 'X1', '2026-10-01', '2026-11-09', 3),
        ('deutsche_post', 'status_text', 'Brief', '2026-11-02', '2026-11-02', 1),
        ('hermes', 'status_code', 'X1', '2026-11-01', '2026-11-01', 1)`.execute(db);
    // The connection triggers filled the switches; deutsche_post's was off by hand.
    await sql`delete from carrier_themes where provider = 'deutsche_post'`.execute(db);
    await sql`insert into installs (kind, id, name, tier, repository, folder, version, "commit",
        auto_update, installed_at, updated_at)
      values ('provider', 'dhl', 'DHL', 'verified', 'r', 'providers/dhl', 'v1.0.26', 'c', 1, ${AT}, ${AT}),
        ('theme', 'carrier_dhl', 'DHL', 'verified', 'r', 'themes/dhl', 'v1.0.26', 'c', 1, ${AT}, ${AT})`.execute(
      db,
    );

    expect(await migrateToLatest(db)).toEqual(["0049-dhl-deutsche-post"]);

    const connections = await sql<{
      id: string;
      provider: string;
      config: string;
      secret_blob: Buffer;
    }>`select id, provider, config, secret_blob from connections order by id`.execute(db);
    expect(connections.rows.map((row) => [row.id, row.provider])).toEqual([
      ["c-account", "dhl_deutsche_post"],
      ["c-hermes", "hermes"],
      ["c-inbox", "imap"],
      ["c-letters", "dhl_deutsche_post"],
    ]);
    for (const row of connections.rows) expect(Buffer.from(row.secret_blob)).toEqual(BLOB);
    const inbox = connections.rows.find((row) => row.id === "c-inbox");
    expect(JSON.parse(inbox?.config ?? "{}")).toEqual({
      host: "imap.example.invalid",
      mutedProviders: ["dhl_deutsche_post", "gls"],
    });
    const carriers = await sql<{ id: string; carrier: string }>`
      select id, carrier from parcels order by id`.execute(db);
    expect(carriers.rows).toEqual([
      { id: "p-dhl", carrier: "dhl_deutsche_post" },
      { id: "p-gls", carrier: "gls" },
      { id: "p-post", carrier: "dhl_deutsche_post" },
    ]);
    const returns = await sql<{ carrier: string }>`select carrier from returns order by id`.execute(
      db,
    );
    expect(returns.rows.map((row) => row.carrier)).toEqual(["dhl_deutsche_post", "hermes"]);
    const jobs = await sql<{ provider: string }>`select provider from jobs`.execute(db);
    expect(jobs.rows).toEqual([{ provider: "dhl_deutsche_post" }]);
    const vocab = await sql`select * from unknown_vocab order by provider, kind, key`.execute(db);
    expect(vocab.rows).toEqual([
      {
        provider: "dhl_deutsche_post",
        kind: "status_code",
        key: "X1",
        first_seen_at: "2026-10-01",
        last_seen_at: "2026-11-09",
        count: 5,
      },
      {
        provider: "dhl_deutsche_post",
        kind: "status_text",
        key: "Brief",
        first_seen_at: "2026-11-02",
        last_seen_at: "2026-11-02",
        count: 1,
      },
      {
        provider: "hermes",
        kind: "status_code",
        key: "X1",
        first_seen_at: "2026-11-01",
        last_seen_at: "2026-11-01",
        count: 1,
      },
    ]);
    const themes = await sql<{ provider: string }>`
      select provider from carrier_themes order by provider`.execute(db);
    expect(themes.rows.map((row) => row.provider)).toEqual(["dhl_deutsche_post", "hermes", "imap"]);
    const installs = await sql<{ id: string }>`select id from installs order by id`.execute(db);
    expect(installs.rows.map((row) => row.id)).toEqual(["carrier_dhl"]);

    // The recreated triggers clear a provider's theme overrides with its connections.
    await sql`insert into carrier_theme_overrides (provider, theme, enabled)
      values ('dhl_deutsche_post', 'carrier_deutsche_post', 0)`.execute(db);
    await sql`delete from connections where provider = 'dhl_deutsche_post'`.execute(db);
    const after = await sql`select * from carrier_theme_overrides`.execute(db);
    expect(after.rows).toEqual([]);
    const off =
      await sql`select provider from carrier_themes where provider = 'dhl_deutsche_post'`.execute(
        db,
      );
    expect(off.rows).toEqual([]);
  } finally {
    await db.destroy();
  }
});
