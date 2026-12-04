import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { STARTER_DIR } from "../../src/builtin-themes.js";
import type { RegisteredProvider } from "../../src/engine/registry.js";
import { providerText } from "../../src/i18n/translate.js";
import { OFFICIAL_REPOSITORY } from "../../src/installs/package.js";
import { STARTER_RECORD } from "../../src/installs/starter.js";
import type { SandboxFiles } from "../../src/sandbox/providers.js";
import { createTestContext, type TestContext } from "../helpers.js";
import { OFFICIAL_CARRIERS } from "../official-carriers.js";
import { buildSandboxFiles } from "./sandbox-build.js";

/**
 * The official providers as the image runs them (decision record 0006): seeded from the starter
 * copy's signed bundles into the data folder and served from one shared sandbox. Each bundle must
 * describe itself exactly as its sources do.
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

const installedProviders = async (): Promise<string[]> =>
  ((await context?.services.installs.list()) ?? [])
    .filter((record) => record.kind === "provider")
    .map((record) => record.id)
    .sort();

describe("the official providers", () => {
  it("are verified installs that describe themselves as their sources do", async () => {
    context = await createTestContext({ starterDir: STARTER_DIR, sandboxFiles: files });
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
    for (const id of ["dhl", "amazon", "hermes"]) {
      expect(existsSync(path.join(installsDir, "providers", id, "provider.mjs"))).toBe(true);
    }
    const seeded = (
      JSON.parse(readFileSync(path.join(installsDir, STARTER_RECORD), "utf8")) as {
        seeded: string[];
      }
    ).seeded;
    expect(seeded).toContain("provider/dhl");

    for (const source of OFFICIAL_CARRIERS) {
      const installed = registry.get(source.info.id);
      expect(installed, source.info.id).toBeDefined();
      if (installed === undefined) continue;
      expect(facts(installed, seen), source.info.id).toEqual(facts(source, crossed));
    }
    // Conditional flows are the provider's call, made in the sandbox.
    const dhl = registry.get("dhl");
    const source = OFFICIAL_CARRIERS.find((provider) => provider.info.id === "dhl");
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
    context = await createTestContext({ starterDir: STARTER_DIR, sandboxFiles: files });
    const { installs, registry } = context.services;
    const before = await installedProviders();
    expect(await installs.uninstall("provider", "hermes")).toBe(true);
    expect(registry.get("hermes")).toBeUndefined();
    expect(registry.get("dhl")).toBeDefined();
    await installs.start();
    await installs.start();
    expect(await installedProviders()).toEqual(before.filter((id) => id !== "hermes"));
    expect(registry.get("hermes")).toBeUndefined();
    expect(registry.get("dhl")).toBeDefined();
    expect(existsSync(path.join(context.dataDir, "installs", "providers", "hermes"))).toBe(false);
  }, 120_000);

  it("stay off from the sources, where the shared sandbox cannot start", async () => {
    context = await createTestContext({ starterDir: STARTER_DIR });
    expect((await installedProviders()).length).toBe(OFFICIAL_CARRIERS.length);
    expect(context.services.registry.get("dhl")).toBeUndefined();
  }, 120_000);
});
