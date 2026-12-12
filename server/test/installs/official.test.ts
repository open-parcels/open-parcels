import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { z } from "zod";
import type { RegisteredProvider } from "../../src/engine/registry.js";
import { providerText } from "../../src/i18n/translate.js";
import { OFFICIAL_REPOSITORY } from "../../src/installs/package.js";
import { OFFICIAL_SET_RECORD, seedKey, writeSeeded } from "../../src/installs/official-set.js";
import { openDatabase } from "../../src/db/database.js";
import type { SandboxFiles } from "../../src/sandbox/providers.js";
import { createTestContext, migrateBefore, type TestContext } from "../helpers.js";
import { OFFICIAL_CARRIERS } from "../official-carriers.js";
import { FakeRemote, serveRealIndex } from "./fake-remote.js";
import { RELEASE_DIR, releaseManifest, serveOfficialRelease } from "./official-release.js";
import { buildSandboxFiles } from "./sandbox-build.js";

/**
 * The official providers as a server runs them (decision records 0006, 0007): installed from the
 * official release's signed bundles into the data folder and served from one shared sandbox. Each
 * bundle must describe itself exactly as its sources do.
 */

let root: string;
let files: SandboxFiles;
let context: TestContext | undefined;

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "open-parcels-official-"));
  files = await buildSandboxFiles(root);
}, 60_000);
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
afterEach(async () => {
  await context?.close();
  context = undefined;
});

const OPTIONS = { unrepresentable: "any", io: "input" } as const;
/** A schema as the core sees it once it crossed the sandbox boundary as JSON Schema. */
const crossed = (schema: z.ZodType): unknown =>
  z.toJSONSchema(z.fromJSONSchema(z.toJSONSchema(schema, OPTIONS)), OPTIONS);
const seen = (schema: z.ZodType): unknown => z.toJSONSchema(schema, OPTIONS);

/** Everything the core knows of a provider without calling it. */
function facts(provider: RegisteredProvider, schema: (s: z.ZodType) => unknown) {
  const { info } = provider;
  return {
    info: {
      ...info,
      configSchema: schema(info.configSchema),
      secretSchema: schema(info.secretSchema),
      signInFlows: info.signInFlows.map((flow) => ({
        ...flow,
        fields: flow.fields === null ? null : schema(flow.fields),
      })),
    },
    manifest: provider.manifest,
    http: provider.http,
    canFetchAccount: provider.canFetchAccount,
    canTrack: provider.canTrack,
    canReadLive: provider.canReadLive,
    canCheckNumber: provider.canCheckNumber,
    canParseEmail: provider.canParseEmail,
    emailRules: provider.emailRules,
  };
}

async function flowIds(provider: RegisteredProvider, config: unknown): Promise<unknown> {
  try {
    return (await provider.signInFlows("account", config)).map((flow) => flow.id);
  } catch (error) {
    return (error as Error).name;
  }
}

/** A server (with the sandbox unless `sources`) that installed the official set from a release. */
async function serverWithOfficialSet(
  options: { dataDir?: string; sources?: boolean } = {},
): Promise<TestContext> {
  const remote = new FakeRemote();
  serveRealIndex(remote);
  serveOfficialRelease(remote, "v1.0.0", "a".repeat(40));
  const made = await createTestContext({
    fetchImpl: remote.fetch,
    ...(options.sources === true ? {} : { sandboxFiles: files }),
    ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
  });
  await made.services.installs.syncOfficialSet();
  return made;
}

const installedProviders = async (): Promise<string[]> =>
  ((await context?.services.installs.list()) ?? [])
    .filter((record) => record.kind === "provider")
    .map((record) => record.id)
    .sort();

describe("the official providers", () => {
  it("are verified installs that describe themselves as their sources do", async () => {
    context = await serverWithOfficialSet();
    const { installs, registry } = context.services;
    const ids = OFFICIAL_CARRIERS.map((provider) => provider.info.id).sort();
    expect(await installedProviders()).toEqual(ids);
    const records = (await installs.list()).filter((record) => record.kind === "provider");
    for (const record of records) {
      expect(record).toMatchObject({
        tier: "verified",
        repository: OFFICIAL_REPOSITORY,
        autoUpdate: true,
      });
      expect(record.digest).toMatch(/^[0-9a-f]{64}$/);
    }
    const installsDir = path.join(context.dataDir, "installs");
    for (const id of ["dhl_deutsche_post", "amazon", "hermes"]) {
      expect(existsSync(path.join(installsDir, "providers", id, "provider.mjs"))).toBe(true);
    }
    const seeded = (
      JSON.parse(readFileSync(path.join(installsDir, OFFICIAL_SET_RECORD), "utf8")) as {
        seeded: string[];
      }
    ).seeded;
    expect(seeded).toContain("provider/dhl_deutsche_post");

    for (const source of OFFICIAL_CARRIERS) {
      const installed = registry.get(source.info.id);
      expect(installed, source.info.id).toBeDefined();
      if (installed === undefined) continue;
      expect(facts(installed, seen), source.info.id).toEqual(facts(source, crossed));
    }
    // Conditional flows are the provider's call, made in the sandbox.
    const dhl = registry.get("dhl_deutsche_post");
    const source = OFFICIAL_CARRIERS.find((provider) => provider.info.id === "dhl_deutsche_post");
    if (dhl === undefined || source === undefined) throw new Error("no DHL");
    for (const config of [{}, { account: "nl" }, { account: "pl" }, { account: 7 }]) {
      expect(await flowIds(dhl, config)).toEqual(await flowIds(source, config));
    }
    expect(await flowIds(dhl, { account: "nl" })).toEqual(["nl_account"]);
    // Its translations came with it.
    expect(providerText("de", "DHL Netherlands account")).toBe("DHL-Konto Niederlande");
    expect(registry.get("hermes")?.emailRules?.length).toBeGreaterThan(0);
  }, 120_000);

  it("stay uninstalled when uninstalled, and start again the same way", async () => {
    context = await serverWithOfficialSet();
    const { installs, registry } = context.services;
    const before = await installedProviders();
    expect(await installs.uninstall("provider", "hermes")).toBe(true);
    expect(registry.get("hermes")).toBeUndefined();
    expect(registry.get("dhl_deutsche_post")).toBeDefined();
    await installs.start();
    await installs.start();
    expect(await installedProviders()).toEqual(before.filter((id) => id !== "hermes"));
    expect(registry.get("hermes")).toBeUndefined();
    expect(registry.get("dhl_deutsche_post")).toBeDefined();
    expect(existsSync(path.join(context.dataDir, "installs", "providers", "hermes"))).toBe(false);
  }, 120_000);

  it("take an older server's DHL over as DHL & Deutsche Post (migration 0049)", async () => {
    // An older server: a DHL connection with its theme switch on, the old dhl provider and the
    // DHL theme installed from an older release that knew neither new id.
    const dataDir = mkdtempSync(path.join(tmpdir(), "open-parcels-upgrade-"));
    const { db } = openDatabase(path.join(dataDir, "openparcels.db"));
    await migrateBefore(db, "0049");
    const at = "2026-12-01T00:00:00.000Z";
    await sql`insert into connections (id, provider, kind, label, config, state, created_at,
        updated_at)
      values ('c-dhl', 'dhl', 'tracking', 'DHL tracking', '{}', 'ok', ${at}, ${at})`.execute(db);
    const install = (kind: string, id: string, folder: string) =>
      sql`insert into installs (kind, id, name, tier, repository, folder, version, "commit",
          auto_update, installed_at, updated_at)
        values (${kind}, ${id}, ${id}, 'verified', ${OFFICIAL_REPOSITORY}, ${folder}, 'v1.0.26',
          ${"0".repeat(40)}, 1, ${at}, ${at})`.execute(db);
    await install("provider", "dhl", "providers/dhl");
    await install("theme", "carrier_dhl", "themes/dhl");
    await db.destroy();
    const installsDir = path.join(dataDir, "installs");
    const oldProvider = path.join(installsDir, "providers", "dhl");
    mkdirSync(oldProvider, { recursive: true });
    writeFileSync(path.join(oldProvider, "provider.mjs"), "export default {};\n");
    cpSync(
      path.join(RELEASE_DIR, "themes", "dhl"),
      path.join(installsDir, "themes", "carrier_dhl"),
      {
        recursive: true,
      },
    );
    const fresh = new Set(["provider/dhl_deutsche_post", "theme/carrier_deutsche_post"]);
    writeSeeded(
      installsDir,
      new Set([
        "provider/dhl",
        ...releaseManifest()
          .items.map(seedKey)
          .filter((key) => !fresh.has(key)),
      ]),
    );

    context = await serverWithOfficialSet({ dataDir });
    const { connections, registry } = context.services;
    expect(await installedProviders()).toEqual(["dhl_deutsche_post"]);
    expect(registry.get("dhl")).toBeUndefined();
    expect(registry.get("dhl_deutsche_post")?.info.name).toBe("DHL & Deutsche Post");
    expect(existsSync(oldProvider)).toBe(false);
    expect((await connections.list()).map((c) => [c.id, c.provider])).toEqual([
      ["c-dhl", "dhl_deutsche_post"],
    ]);
    const app = await context.app();
    const themes = (await app.inject({ url: "/api/v1/themes" })).json<{ id: string }[]>();
    expect(themes.map((theme) => theme.id)).toEqual(
      expect.arrayContaining(["carrier_dhl", "carrier_deutsche_post"]),
    );
  }, 120_000);

  it("leave DHL & Deutsche Post uninstalled where the user had uninstalled DHL", async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "open-parcels-upgrade-"));
    const { db } = openDatabase(path.join(dataDir, "openparcels.db"));
    await migrateBefore(db, "0049");
    await db.destroy();
    const installsDir = path.join(dataDir, "installs");
    mkdirSync(installsDir, { recursive: true });
    const fresh = new Set(["provider/dhl_deutsche_post", "theme/carrier_deutsche_post"]);
    // Every item seeded, dhl too; none installed (the user uninstalled them).
    writeSeeded(
      installsDir,
      new Set([
        "provider/dhl",
        ...releaseManifest()
          .items.map(seedKey)
          .filter((k) => !fresh.has(k)),
      ]),
    );
    context = await serverWithOfficialSet({ dataDir });
    expect(await installedProviders()).toEqual([]);
    expect(context.services.registry.get("dhl_deutsche_post")).toBeUndefined();
    const seeded = (
      JSON.parse(readFileSync(path.join(installsDir, OFFICIAL_SET_RECORD), "utf8")) as {
        seeded: string[];
      }
    ).seeded;
    expect(seeded).toEqual(expect.arrayContaining([...fresh]));
    const themes = (await context.services.installs.list()).filter((r) => r.kind === "theme");
    expect(themes.map((record) => record.id)).not.toContain("carrier_deutsche_post");
  }, 120_000);

  it("stay off from the sources, where the shared sandbox cannot start; declarative ones run", async () => {
    context = await serverWithOfficialSet({ sources: true });
    expect((await installedProviders()).length).toBe(OFFICIAL_CARRIERS.length);
    expect(context.services.registry.get("dhl_deutsche_post")).toBeUndefined();
    // Data only: the core runs their rules itself, no sandbox needed.
    expect(context.services.registry.get("zalando")?.emailRules).not.toBeNull();
  }, 120_000);
});
