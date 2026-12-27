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

    expect(await migrateToLatest(db)).toEqual([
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
    // 0049's note for the install service of its time is gone again (0063).
    const setting = await sql`select key from settings where key like 'migration_0049%'`.execute(
      db,
    );
    expect(setting.rows).toEqual([]);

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

it("merges parcels of the old ids that share a tracking number into the first one (0049)", async () => {
  const { db } = openDatabase(":memory:");
  try {
    await migrateBefore(db, "0049");
    await sql`insert into connections (id, provider, kind, label, config, state, created_at,
        updated_at)
      values ('c-1', 'dhl', 'tracking', 'c', '{}', 'ok', ${AT}, ${AT}),
        ('c-2', 'deutsche_post', 'tracking', 'c', '{}', 'ok', ${AT}, ${AT})`.execute(db);
    const parcel = (id: string, carrier: string, seen: string, label: string | null) =>
      sql`insert into parcels (id, carrier, tracking_number, direction, status, label,
          first_seen_at, last_seen_at, updated_at)
        values (${id}, ${carrier}, 'RR123456785DE', 'receiving', 'in_transit', ${label}, ${seen},
          ${seen}, ${seen})`.execute(db);
    await parcel("p-old", "dhl", "2026-11-01T00:00:00.000Z", null);
    await parcel("p-new", "deutsche_post", "2026-11-05T00:00:00.000Z", "Letter");
    await sql`insert into parcel_connections (parcel_id, connection_id, role, last_seen_at)
      values ('p-old', 'c-1', 'primary', ${AT}), ('p-new', 'c-2', 'primary', ${AT}),
        ('p-new', 'c-1', 'primary', ${AT})`.execute(db);
    await sql`insert into parcel_events (parcel_id, connection_id, at, status, raw_status,
        fingerprint, updated_at)
      values ('p-new', 'c-2', ${AT}, 'in_transit', 'Eingeliefert', 'f-1', ${AT})`.execute(db);
    await sql`insert into orders (id, shop, order_number, created_at, updated_at)
      values ('o-1', 'amazon', 'TEST-1', ${AT}, ${AT})`.execute(db);
    await sql`insert into order_parcels (order_id, parcel_id) values ('o-1', 'p-new')`.execute(db);

    expect(await migrateToLatest(db)).toEqual([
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

    const parcels = await sql`select id, carrier, label from parcels`.execute(db);
    expect(parcels.rows).toEqual([{ id: "p-old", carrier: "dhl_deutsche_post", label: "Letter" }]);
    const links = await sql<{ connection_id: string }>`
      select connection_id from parcel_connections where parcel_id = 'p-old'
      order by connection_id`.execute(db);
    expect(links.rows.map((row) => row.connection_id)).toEqual(["c-1", "c-2"]);
    const events = await sql`select parcel_id from parcel_events`.execute(db);
    expect(events.rows).toEqual([{ parcel_id: "p-old" }]);
    const orders = await sql`select order_id, parcel_id from order_parcels`.execute(db);
    expect(orders.rows).toEqual([{ order_id: "o-1", parcel_id: "p-old" }]);
    const setting = await sql`select key from settings where key like 'migration_0049%'`.execute(
      db,
    );
    expect(setting.rows).toEqual([]);
  } finally {
    await db.destroy();
  }
});
