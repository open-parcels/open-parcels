import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import { MIGRATIONS, openDatabase } from "../../src/db/database.js";
import { FakeWorld, fakePost } from "../fakes/carriers.js";
import { createTestContext, migrateBefore, signIn, type TestContext } from "../helpers.js";

const PAPER = fileURLToPath(new URL("../../themes/paper/", import.meta.url));
const THEME = "carrier_fakepost";

let context: TestContext;
let app: App;
let headers: Record<string, string>;

/** Installs a copy of the paper theme as the fake carrier's theme. */
function installCarrierTheme(): void {
  const dir = path.join(context.services.themes.installDir, THEME);
  cpSync(PAPER, dir, { recursive: true });
  const file = path.join(dir, "open-parcels-theme.json");
  const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...manifest, id: THEME, name: "Fake Post" }));
  context.services.themes.reload();
}

beforeEach(async () => {
  context = await createTestContext({ providers: [fakePost(new FakeWorld())] });
  app = await context.app();
  const session = await signIn(context, app);
  headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
});
afterEach(async () => {
  await context.close();
});

async function carrierTheme(): Promise<boolean | null | undefined> {
  const carriers = (await app.inject({ url: "/api/v1/carriers", headers })).json<
    { id: string; theme: boolean | null }[]
  >();
  return carriers.find((carrier) => carrier.id === "fakepost")?.theme;
}

async function menuHasTheme(): Promise<boolean> {
  const themes = (await app.inject({ url: "/api/v1/themes" })).json<{ id: string }[]>();
  return themes.some((theme) => theme.id === THEME);
}

async function addConnection(label: string): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/connections",
    headers,
    payload: { provider: "fakepost", kind: "tracking", label },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

async function removeConnection(id: string): Promise<void> {
  const response = await app.inject({
    method: "DELETE",
    url: `/api/v1/connections/${id}`,
    headers,
  });
  expect(response.statusCode).toBe(204);
}

async function setTheme(enabled: boolean, provider = "fakepost"): Promise<number> {
  const response = await app.inject({
    method: "PUT",
    url: `/api/v1/carriers/${provider}/theme`,
    headers,
    payload: { enabled },
  });
  return response.statusCode;
}

describe("a carrier's Enable theme switch", () => {
  it("is null without a theme, and cannot be set then", async () => {
    expect(await carrierTheme()).toBeNull();
    expect(await setTheme(true)).toBe(404);
    expect(await setTheme(true, "nope")).toBe(404);
  });

  it("is off when only the provider is there, and the admin switches it", async () => {
    installCarrierTheme();
    expect(await carrierTheme()).toBe(false);
    expect(await menuHasTheme()).toBe(false);
    expect(await setTheme(true)).toBe(204);
    expect(await carrierTheme()).toBe(true);
    expect(await menuHasTheme()).toBe(true);
    expect(await setTheme(false)).toBe(204);
    expect(await menuHasTheme()).toBe(false);
  });

  it("goes on with an added connection and off with the last one deleted", async () => {
    installCarrierTheme();
    const first = await addConnection("One");
    expect(await carrierTheme()).toBe(true);
    expect(await menuHasTheme()).toBe(true);
    // The admin's choice stands while connections remain.
    expect(await setTheme(false)).toBe(204);
    const second = await addConnection("Two");
    expect(await carrierTheme()).toBe(true);
    await removeConnection(first);
    expect(await carrierTheme()).toBe(true);
    await removeConnection(second);
    expect(await carrierTheme()).toBe(false);
    expect(await menuHasTheme()).toBe(false);
  });

  it("does not follow a connection being disabled", async () => {
    installCarrierTheme();
    const id = await addConnection("One");
    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/connections/${id}`,
      headers,
      payload: { enabled: false },
    });
    expect(response.statusCode).toBe(200);
    expect(await menuHasTheme()).toBe(true);
  });
});

describe("migration 0043", () => {
  it("switches on the providers with a connection that is not disabled", async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "open-parcels-0043-"));
    const { db } = openDatabase(path.join(dataDir, "openparcels.db"));
    try {
      await migrateBefore(db, "0043");
      const insert = (id: string, provider: string, state: string) =>
        sql`insert into connections (id, provider, kind, label, config, state, created_at, updated_at)
          values (${id}, ${provider}, 'tracking', ${id}, '{}', ${state}, 't', 't')`.execute(db);
      await insert("a", "used", "ok");
      await insert("b", "used", "disabled");
      await insert("c", "paused", "disabled");
      const migration = MIGRATIONS["0043-carrier-theme-switch"];
      if (migration === undefined) throw new Error("migration 0043 is missing");
      await migration.up(db);
      const rows = await sql<{ provider: string }>`select provider from carrier_themes`.execute(db);
      expect(rows.rows.map((row) => row.provider)).toEqual(["used"]);
    } finally {
      await db.destroy();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
