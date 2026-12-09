import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OFFICIAL_REPOSITORY, verifyPackage } from "../../src/installs/package.js";
import { OFFICIAL_SET_RECORD, seedKey } from "../../src/installs/official-set.js";
import { OFFICIAL_CARRIERS } from "../official-carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";
import { FakeRemote, serveRealIndex } from "./fake-remote.js";
import {
  RAW,
  RELEASE_DIR,
  releaseManifest,
  serveOfficialRelease,
  TAGS_URL,
} from "./official-release.js";
import { buildSandboxFiles } from "./sandbox-build.js";

/**
 * The official set (decision record 0007): the image carries no providers or themes; a server
 * installs the official repository's newest release from the repository, once per id.
 */

const OLD = "a".repeat(40);
const NEWER = "b".repeat(40);

let context: TestContext | undefined;
const scratch: string[] = [];

afterEach(async () => {
  await context?.close();
  context = undefined;
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const themeIds = () =>
  releaseManifest()
    .items.filter((item) => item.kind === "theme")
    .map((item) => item.id)
    .sort();

async function installedThemes(): Promise<string[]> {
  const records = (await context?.services.installs.list()) ?? [];
  return records
    .filter((record) => record.kind === "theme")
    .map((record) => record.id)
    .sort();
}

const readRecord = (dataDir: string): string[] =>
  (
    JSON.parse(readFileSync(path.join(dataDir, "installs", OFFICIAL_SET_RECORD), "utf8")) as {
      seeded: string[];
    }
  ).seeded;

/** A server that installed the release at OLD as v1.0.0. */
async function installedServer(
  options: { sandbox?: boolean } = {},
): Promise<{ remote: FakeRemote; context: TestContext }> {
  const remote = new FakeRemote();
  serveRealIndex(remote);
  serveOfficialRelease(remote, "v1.0.0", OLD);
  let sandboxFiles;
  if (options.sandbox === true) {
    const root = mkdtempSync(path.join(tmpdir(), "open-parcels-set-"));
    scratch.push(root);
    sandboxFiles = await buildSandboxFiles(root);
  }
  const made = await createTestContext({
    fetchImpl: remote.fetch,
    ...(sandboxFiles === undefined ? {} : { sandboxFiles }),
  });
  await made.services.installs.syncOfficialSet();
  return { remote, context: made };
}

describe("the official set", () => {
  it("comes from a release signed by the registry key that lists every carrier theme", () => {
    const manifest = releaseManifest();
    expect(manifest.package).toBe("official");
    expect(themeIds().length).toBeGreaterThan(80);
    const body = readFileSync(path.join(RELEASE_DIR, "open-parcels-package.json"));
    const changed = Buffer.concat([body, Buffer.from(" ")]);
    const signature = readFileSync(path.join(RELEASE_DIR, "open-parcels-package.json.sig"), "utf8");
    expect(() => verifyPackage(changed, signature)).toThrow(/not signed/);
  });

  it("starts empty without network, then installs once the repository answers", async () => {
    const remote = new FakeRemote();
    serveRealIndex(remote);
    context = await createTestContext({ fetchImpl: remote.fetch });
    const { installs, themes } = context.services;
    expect(await installs.list()).toEqual([]);
    await expect(installs.syncOfficialSet()).rejects.toThrow();
    expect(installs.officialSet).toMatchObject({ state: "unreachable", version: null });
    expect(themes.available(new Set()).map((theme) => theme.id)).toEqual(["default", "paper"]);
    const app = await context.app();
    const status = (await app.inject({ url: "/api/v1/status" })).json<{
      official_set: { state: string; error: string | null };
    }>();
    expect(status.official_set.state).toBe("unreachable");
    expect(status.official_set.error).not.toBeNull();

    serveOfficialRelease(remote, "v1.0.0", OLD);
    const added = await installs.syncOfficialSet();
    expect(added).toBe(releaseManifest().items.filter((item) => item.kind !== "consumer").length);
    expect(installs.officialSet).toMatchObject({
      state: "ready",
      error: null,
      version: "v1.0.0",
      progress: null,
    });
    expect(await installedThemes()).toEqual(themeIds());
    const dhl = (await installs.list()).find((record) => record.id === "carrier_dhl");
    expect(dhl).toMatchObject({
      tier: "verified",
      repository: OFFICIAL_REPOSITORY,
      autoUpdate: true,
      version: "v1.0.0",
      commit: OLD,
    });
    // From the sources the shared sandbox cannot start: the providers are installed, but off.
    const providers = (await installs.list()).filter((record) => record.kind === "provider");
    expect(providers.length).toBe(OFFICIAL_CARRIERS.length);
    expect(context.services.registry.get("dhl_deutsche_post")).toBeUndefined();
    expect(readRecord(context.dataDir)).toContain("theme/carrier_dhl");
    const installed = await app.inject({ url: "/api/v1/providers/installed" });
    expect(installed.json<{ official_set: { state: string } }>().official_set.state).toBe("ready");
  });

  it("never brings back an uninstalled item", async () => {
    ({ context } = await installedServer());
    const { installs, themes } = context.services;
    await installs.uninstall("theme", "carrier_dhl");
    expect(await installs.syncOfficialSet()).toBe(0);
    await installs.start();
    expect(await installedThemes()).not.toContain("carrier_dhl");
    expect(existsSync(path.join(themes.installDir, "carrier_dhl"))).toBe(false);
  });

  it("keeps an upgraded server's installs and installs only ids new in the release", async () => {
    // A server from the starter-copy days (decision record 0006): its record is `starter.json`,
    // it lists every id but the DHL theme, which is not installed either.
    const dataDir = mkdtempSync(path.join(tmpdir(), "open-parcels-upgrade-"));
    const installsDir = path.join(dataDir, "installs");
    mkdirSync(installsDir, { recursive: true });
    const seeded = releaseManifest()
      .items.map(seedKey)
      .filter((key) => key !== "theme/carrier_dhl");
    writeFileSync(
      path.join(installsDir, "starter.json"),
      JSON.stringify({ schema: 1, seeded }, null, 2),
    );
    const remote = new FakeRemote();
    serveRealIndex(remote);
    serveOfficialRelease(remote, "v1.0.0", OLD);
    context = await createTestContext({ dataDir, fetchImpl: remote.fetch });
    expect(await context.services.installs.syncOfficialSet()).toBe(1);
    expect(await installedThemes()).toEqual(["carrier_dhl"]);
    expect(existsSync(path.join(installsDir, "starter.json"))).toBe(false);
    expect(readRecord(dataDir)).toContain("theme/carrier_dhl");
  });

  it("offers a carrier's themes while their Enable theme switches are on", async () => {
    // The provider says which themes it ships; DHL & Deutsche Post ships two.
    const providers = OFFICIAL_CARRIERS.filter((p) => p.info.id === "dhl_deutsche_post");
    const remote = new FakeRemote();
    serveRealIndex(remote);
    serveOfficialRelease(remote, "v1.0.0", OLD);
    context = await createTestContext({ fetchImpl: remote.fetch, providers });
    await context.services.installs.syncOfficialSet();
    const app = await context.app();
    const themes = async () =>
      (await app.inject({ url: "/api/v1/themes" })).json<{ id: string }[]>().map((t) => t.id);
    expect(await themes()).toEqual(["default", "paper"]);
    const now = context.clock.now().toISOString();
    await context.services.db
      .insertInto("connections")
      .values({
        id: "c1",
        provider: "dhl_deutsche_post",
        kind: "tracking",
        label: "DHL",
        config: "{}",
        state: "ok",
        created_at: now,
        updated_at: now,
      })
      .execute();
    expect(await themes()).toEqual(["default", "paper", "carrier_deutsche_post", "carrier_dhl"]);
    await context.services.db.deleteFrom("connections").execute();
    expect(await themes()).toEqual(["default", "paper"]);
  });

  it("refuses an item whose file does not match the signed package, and tries it again", async () => {
    const remote = new FakeRemote();
    serveRealIndex(remote);
    serveOfficialRelease(remote, "v1.0.0", OLD);
    const dhl = releaseManifest().items.find((item) => item.id === "carrier_dhl");
    const css = RAW(OLD, `${dhl?.folder ?? ""}/theme.css`);
    const original = remote.files.get(css);
    remote.files.set(css, `${String(original)}\n/* changed */\n`);
    context = await createTestContext({ fetchImpl: remote.fetch });
    await context.services.installs.syncOfficialSet();
    const installed = await installedThemes();
    expect(installed).not.toContain("carrier_dhl");
    expect(installed.length).toBe(themeIds().length - 1);
    expect(readRecord(context.dataDir)).not.toContain("theme/carrier_dhl");
    if (original !== undefined) remote.files.set(css, original);
    expect(await context.services.installs.syncOfficialSet()).toBe(1);
    expect(await installedThemes()).toContain("carrier_dhl");
  });

  it("updates from the newest release's signed package", async () => {
    let remote: FakeRemote;
    ({ remote, context } = await installedServer({ sandbox: true }));
    serveOfficialRelease(remote, "v9.0.0", NEWER);
    const results = await context.services.installs.updateAll();
    // Every theme and every provider of the package (providers tried in a sandbox each).
    expect(results.length).toBe(releaseManifest().items.length);
    expect(results.every((result) => result.error === null)).toBe(true);
    const dhl = (await context.services.installs.list()).find((r) => r.id === "carrier_dhl");
    expect(dhl).toMatchObject({ version: "v9.0.0", commit: NEWER });
    expect(dhl?.previous?.commit).toBe(OLD);
    // Nothing newer: no item files are read again.
    const asked = remote.asked.length;
    expect(await context.services.installs.updateAll()).toEqual([]);
    expect(remote.asked.slice(asked).filter((url) => url.includes("/themes/"))).toEqual([]);
  }, 300_000);

  it("keeps an install the newest package no longer lists, as an older server keeps dhl", async () => {
    // An older server's dhl, against a release where it became dhl_deutsche_post: the update pass
    // reports it and leaves it as it is, so the old provider keeps working at its version.
    const remote = new FakeRemote();
    serveRealIndex(remote);
    remote.json(TAGS_URL, [{ name: "v9.0.0", commit: { sha: NEWER } }]);
    for (const file of ["open-parcels-package.json", "open-parcels-package.json.sig"]) {
      remote.files.set(RAW(NEWER, file), readFileSync(path.join(RELEASE_DIR, file)));
    }
    context = await createTestContext({ fetchImpl: remote.fetch });
    const at = context.clock.now().toISOString();
    await context.services.db
      .insertInto("installs")
      .values({
        kind: "provider",
        id: "dhl",
        name: "DHL",
        tier: "verified",
        repository: OFFICIAL_REPOSITORY,
        folder: "providers/dhl",
        version: "v1.0.26",
        commit: "0".repeat(40),
        auto_update: 1,
        installed_at: at,
        updated_at: at,
      })
      .execute();
    expect(await context.services.installs.updateAll()).toEqual([
      { id: "dhl", error: "the signed package no longer lists it" },
    ]);
    const kept = (await context.services.installs.list()).find((r) => r.id === "dhl");
    expect(kept).toMatchObject({ version: "v1.0.26" });
  });

  it("never moves an install to an older release", async () => {
    let remote: FakeRemote;
    ({ remote, context } = await installedServer());
    remote.json(TAGS_URL, [{ name: "v0.0.1", commit: { sha: NEWER } }]);
    const before = await context.services.installs.list();
    expect(await context.services.installs.updateAll()).toEqual([]);
    // No item file of the older tag is read.
    expect(remote.asked.filter((url) => url.includes(NEWER) && url.includes("/themes/"))).toEqual(
      [],
    );
    expect(await context.services.installs.list()).toEqual(before);
  });

  it("reports a newer release without a package once, not per install", async () => {
    let remote: FakeRemote;
    ({ remote, context } = await installedServer());
    remote.json(TAGS_URL, [{ name: "v9.0.0", commit: { sha: NEWER } }]);
    const before = await context.services.installs.list();
    expect(await context.services.installs.updateAll()).toEqual([]);
    // The update pass and the official set's pass each read the package once.
    expect(remote.asked.filter((url) => url.includes(NEWER))).toEqual([
      RAW(NEWER, "open-parcels-package.json"),
      RAW(NEWER, "open-parcels-package.json"),
    ]);
    expect(await context.services.installs.list()).toEqual(before);
    expect(context.services.installs.officialSet.state).toBe("unreachable");
  });
});
