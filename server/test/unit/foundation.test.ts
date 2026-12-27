import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { hashPassword, humanCode, verifyPassword } from "../../src/auth/crypto.js";
import { clientKey, LoginThrottle } from "../../src/auth/throttle.js";
import { ConfigError, loadConfig } from "../../src/config.js";
import {
  DecryptionError,
  loadSecretKey,
  SecretBox,
  SecretKeyError,
} from "../../src/crypto/secrets.js";
import { inTransaction } from "../../src/db/atomic.js";
import { MIGRATIONS, migrateToLatest, openDatabase } from "../../src/db/database.js";
import { runMigrations } from "../../src/db/migrate.js";
import { redactText, redactValue } from "../../src/log/redact.js";
import { FakeClock, OWNER_PASSWORD } from "../helpers.js";

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "open-parcels-unit-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("config", () => {
  it("keeps a public address's path prefix, with or without the trailing slash (AU-1-82)", () => {
    for (const value of ["https://example.org/parcels", "https://example.org/parcels/"]) {
      const { publicUrl } = loadConfig({ OPENPARCELS_PUBLIC_URL: value });
      expect(new URL("parcels/p1", publicUrl).href).toBe("https://example.org/parcels/parcels/p1");
    }
  });

  it("applies defaults", () => {
    const config = loadConfig({});
    expect(config.port).toBe(3000);
    expect(config.databasePath.endsWith("openparcels.db")).toBe(true);
    expect(config.secureCookies).toBe(false);
    expect(config.ingressPort).toBeUndefined();
  });

  it("rejects invalid values with a readable message", () => {
    expect(() => loadConfig({ OPENPARCELS_PORT: "99999" })).toThrow(ConfigError);
    expect(() => loadConfig({ OPENPARCELS_LOG_LEVEL: "loud" })).toThrow(/OPENPARCELS_LOG_LEVEL/);
  });

  it("parses boolean flags", () => {
    expect(loadConfig({ OPENPARCELS_SECURE_COOKIES: "yes" }).secureCookies).toBe(true);
  });
});

describe("redaction", () => {
  it("masks emails, coordinates, tracking and order numbers, and bearer tokens", () => {
    const text =
      "user mail jane.doe@example.com at 52.123456,5.654321 parcel 00340434000000000001 order 000-0000000-0000001 Bearer abc.def";
    const result = redactText(text);
    expect(result).not.toContain("jane.doe@example.com");
    expect(result).not.toContain("52.123456");
    expect(result).not.toContain("00340434000000000001");
    expect(result).not.toContain("0000000-0000001");
    expect(result).not.toContain("abc.def");
    expect(result).toContain("0034…");
  });

  it("removes secret keys at any depth and scrubs text values", () => {
    const redacted = "[redacted]";
    const value = redactValue({
      user: { password: OWNER_PASSWORD, note: "mail a@example.invalid" },
      list: [{ refresh_token: "x" }],
    });
    expect(value).toEqual({
      user: { password: redacted, note: "mail [email]" },
      list: [{ refresh_token: redacted }],
    });
  });

  it("masks codes mixing capitals and digits, and other properties of errors (AU-1-84)", async () => {
    expect(redactText("shipment 1Z999AA10123456784 left")).toBe("shipment 1Z99… left");
    expect(redactText("version 2026-12-23 build 42")).toBe("version 2026-12-23 build 42");
    const lines: string[] = [];
    const { pino } = await import("pino");
    const { loggerOptions } = await import("../../src/log/logger.js");
    const logger = pino(loggerOptions("info"), {
      write: (line: string) => {
        lines.push(line);
      },
    });
    const error = Object.assign(new Error("failed"), { body: "mail a@example.invalid" });
    const deep = { a: { b: { c: { password: OWNER_PASSWORD, note: "b@example.invalid" } } } };
    logger.warn({ err: error, deep }, "x");
    expect(lines.join("")).not.toContain("example.invalid");
    expect(lines.join("")).not.toContain(OWNER_PASSWORD);
  });

  it("leaves setup codes alone, because they contain no digits", () => {
    const code = humanCode();
    expect(code).toMatch(/^[A-Z]{4}-[A-Z]{4}-[A-Z]{4}$/);
    expect(redactText(`code ${code}`)).toBe(`code ${code}`);
  });
});

describe("secrets", () => {
  it("round-trips and binds ciphertext to its associated data", () => {
    const box = new SecretBox(randomBytes(32));
    const blob = box.encryptJson({ user: "a", password: "b" }, "connection:1:secret");
    expect(box.decryptJson(blob, "connection:1:secret")).toEqual({ user: "a", password: "b" });
    expect(() => box.decrypt(blob, "connection:2:secret")).toThrow(DecryptionError);
  });

  it("fails loudly with another key instead of returning garbage", () => {
    const blob = new SecretBox(randomBytes(32)).encrypt("value", "ad");
    expect(() => new SecretBox(randomBytes(32)).decrypt(blob, "ad")).toThrow(DecryptionError);
  });

  it("detects tampering", () => {
    const box = new SecretBox(randomBytes(32));
    const blob = box.encrypt("value", "ad");
    blob[blob.length - 1] = (blob.at(-1) ?? 0) ^ 0xff;
    expect(() => box.decrypt(blob, "ad")).toThrow(DecryptionError);
  });

  it("creates a key file once and reuses it", () => {
    const dir = tempDir();
    const first = loadSecretKey(undefined, dir);
    const second = loadSecretKey(undefined, dir);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.key.equals(first.key)).toBe(true);
    expect(readFileSync(path.join(dir, "secret.key"), "utf8").trim()).toBe(
      first.key.toString("base64"),
    );
    if (process.platform !== "win32") {
      expect(statSync(path.join(dir, "secret.key")).mode & 0o777).toBe(0o600);
    }
  });

  it("prefers the environment key and validates its length", () => {
    const key = randomBytes(32);
    expect(loadSecretKey(key.toString("base64"), tempDir()).key.equals(key)).toBe(true);
    expect(() => loadSecretKey(randomBytes(16).toString("base64"), tempDir())).toThrow(
      SecretKeyError,
    );
  });
});

describe("passwords", () => {
  it("verifies the right password only", async () => {
    const hash = await hashPassword("a long enough password");
    expect(hash.startsWith("scrypt$")).toBe(true);
    await expect(verifyPassword("a long enough password", hash)).resolves.toBe(true);
    await expect(verifyPassword("a long enough passworD", hash)).resolves.toBe(false);
    await expect(verifyPassword("anything", "not-a-hash")).resolves.toBe(false);
  });
});

describe("login throttle", () => {
  it("counts an IPv6 client per /64, so rotating addresses gives no new guesses (AU-1-61)", () => {
    expect(clientKey("2001:db8:1:2::5")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(clientKey("::1")).toBe("0:0:0:0::/64");
    expect(clientKey("::ffff:192.0.2.7")).toBe("192.0.2.7");
    expect(clientKey("192.0.2.7")).toBe("192.0.2.7");
    const throttle = new LoginThrottle(new FakeClock());
    for (let host = 1; host <= 5; host += 1) throttle.attempt(`2001:db8:1:2::${String(host)}`);
    expect(throttle.retryAfterSeconds("2001:db8:1:2::ffff")).toBeGreaterThan(0);
    expect(throttle.retryAfterSeconds("2001:db8:1:3::1")).toBe(0);
  });

  it("counts attempts before the check; only the admin's success clears them (AU-1-20)", () => {
    const clock = new FakeClock();
    const throttle = new LoginThrottle(clock);
    // Parallel guesses: each counts before any password is checked.
    const pending = Array.from({ length: 5 }, () => throttle.attempt("ip"));
    expect(throttle.retryAfterSeconds("ip")).toBeGreaterThan(0);
    // A reader login takes back only its own attempt, never the admin guesses.
    pending[0]?.succeeded(false);
    throttle.attempt("ip");
    expect(throttle.retryAfterSeconds("ip")).toBeGreaterThan(0);
    pending[1]?.succeeded(true);
    expect(throttle.retryAfterSeconds("ip")).toBe(0);
  });

  it("blocks after five failures and recovers after the window", () => {
    const clock = new FakeClock();
    const throttle = new LoginThrottle(clock);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(throttle.retryAfterSeconds("ip")).toBe(0);
      throttle.recordFailure("ip");
    }
    expect(throttle.retryAfterSeconds("ip")).toBeGreaterThan(0);
    expect(throttle.retryAfterSeconds("other")).toBe(0);
    clock.advance(15 * 60 * 1000 + 1);
    expect(throttle.retryAfterSeconds("ip")).toBe(0);
  });

  it("does not grow without bound with many one-off addresses (OP-006)", () => {
    const clock = new FakeClock();
    const throttle = new LoginThrottle(clock, 5, 15 * 60 * 1000, 100);
    for (let n = 0; n < 100; n += 1) throttle.recordFailure(`old-${n}`);
    clock.advance(15 * 60 * 1000 + 1);
    // Expired addresses make room first.
    throttle.recordFailure("new-0");
    expect(throttle.size).toBe(1);
    // Live ones are capped too: the oldest go, a blocked address stays blocked while recent.
    for (let n = 1; n < 250; n += 1) throttle.recordFailure(`new-${n}`);
    expect(throttle.size).toBeLessThanOrEqual(100);
    for (let attempt = 0; attempt < 5; attempt += 1) throttle.recordFailure("guesser");
    expect(throttle.retryAfterSeconds("guesser")).toBeGreaterThan(0);
  });
});

describe("migrations", () => {
  it("apply once and are idempotent", async () => {
    const { db } = openDatabase(path.join(tempDir(), "db.sqlite"));
    try {
      expect(await migrateToLatest(db)).toEqual([
        "0001-initial",
        "0002-reconciler",
        "0003-sign-in-attempts",
        "0004-lookup-state",
        "0005-archive-reason",
        "0006-auto-created-sources",
        "0007-event-coordinates",
        "0008-order-items",
        "0009-idle-source-state",
        "0010-order-lifecycle",
        "0011-setting-overrides",
        "0012-session-roles",
        "0013-geocoded-events",
        "0014-place-candidates",
        "0015-order-sources",
        "0016-manual-at",
        "0017-join-indexes",
        "0018-returns",
        "0019-glossary-names",
        "0020-ha-import-markers",
        "0021-order-totals",
        "0022-live-state-connection",
        "0023-geocoding-opt-in",
        "0024-dead-schema",
        "0025-state-reasons",
        "0026-logins",
        "0027-sync-changes",
        "0028-list-order-index",
        "0029-jobs",
        "0030-imported",
        "0031-consumers",
        "0032-ha-marker-fingerprints",
        "0033-installs",
        "0034-scale-list-indexes",
        "0035-timeline-entries",
        "0036-delivery-photos",
        "0037-email-readers",
        "0038-installed-code",
        "0039-order-parcels",
        "0040-courier-positions",
        "0041-carrier-themes",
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
      expect(await migrateToLatest(db)).toEqual([]);
      // Every table rebuild kept its references whole (OP-025).
      expect((await sql`pragma foreign_key_check`.execute(db)).rows).toEqual([]);
    } finally {
      // Windows cannot delete an open database file; close it even when an assertion fails.
      await db.destroy();
    }
  });
});

describe("inTransaction", () => {
  it("leaves nothing behind when a step of a migration fails (OP-025)", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "op-atomic-"));
    const { db } = openDatabase(path.join(dir, "test.db"));
    try {
      await expect(
        inTransaction(db, async () => {
          await sql`create table half (id integer)`.execute(db);
          throw new Error("disk full");
        }),
      ).rejects.toThrow("disk full");
      const tables = await sql`select name from sqlite_master where name = 'half'`.execute(db);
      expect(tables.rows).toEqual([]);
    } finally {
      await db.destroy();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runMigrations (AU-1-30)", () => {
  const withDb = async (work: (db: Kysely<unknown>) => Promise<void>) => {
    const dir = mkdtempSync(path.join(tmpdir(), "op-migrate-"));
    const { db } = openDatabase(path.join(dir, "test.db"));
    try {
      await work(db as Kysely<unknown>);
    } finally {
      await db.destroy();
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const names = async (db: Kysely<unknown>) =>
    (await sql<{ name: string }>`select name from kysely_migration`.execute(db)).rows.map(
      (row) => row.name,
    );

  const create = (table: string) => async (d: Kysely<unknown>) => {
    await sql.raw(`create table ${table} (id integer)`).execute(d);
  };

  it("records a migration together with its work, and neither when it fails", async () => {
    await withDb(async (db) => {
      const migrations: Record<string, { up: (d: Kysely<unknown>) => Promise<void> }> = {
        "0001-a": { up: create("a") },
        "0002-b": {
          up: async (d) => {
            await create("b")(d);
            throw new Error("killed");
          },
        },
      };
      await expect(runMigrations(db, migrations)).rejects.toThrow("0002-b failed");
      expect(await names(db)).toEqual(["0001-a"]);
      const tables = await sql`select name from sqlite_master where name = 'b'`.execute(db);
      expect(tables.rows).toEqual([]);
      // The next start repeats it cleanly.
      migrations["0002-b"] = { up: create("b") };
      expect(await runMigrations(db, migrations)).toEqual(["0002-b"]);
      expect(await runMigrations(db, migrations)).toEqual([]);
    });
  });

  it("refuses a database a newer version migrated", async () => {
    await withDb(async (db) => {
      const up = () => Promise.resolve();
      await runMigrations(db, { "0001-a": { up }, "0002-b": { up } });
      await expect(runMigrations(db, { "0001-a": { up } })).rejects.toThrow("0002-b");
    });
  });

  it("migrates a fresh database to the latest schema", async () => {
    await withDb(async (db) => {
      expect((await runMigrations(db, MIGRATIONS)).length).toBe(Object.keys(MIGRATIONS).length);
    });
  });
});
