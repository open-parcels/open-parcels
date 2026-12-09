import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { STARTER_DIR } from "../../src/builtin-themes.js";
import { OFFICIAL_REPOSITORY, verifyPackage } from "../../src/installs/package.js";
import { readStarterCopy, STARTER_RECORD } from "../../src/installs/starter.js";
import { OFFICIAL_CARRIERS } from "../official-carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";
import { FakeRemote, serveRealIndex } from "./fake-remote.js";
import { buildSandboxFiles } from "./sandbox-build.js";

/** The image's starter copy of the official repository (decision record 0006). */

const NEWER = "b".repeat(40);
const RAW = (commit: string, file: string) =>
  `https://raw.githubusercontent.com/open-parcels/open-parcels-providers/${commit}/${file}`;

let context: TestContext | undefined;
const scratch: string[] = [];

afterEach(async () => {
  await context?.close();
  context = undefined;
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function starterCopy() {
  const copy = readStarterCopy(STARTER_DIR);
  if (copy === null) throw new Error("no starter copy: run npm run providers");
  return copy;
}

const themeIds = () =>
  starterCopy()
    .manifest.items.filter((item) => item.kind === "theme")
    .map((item) => item.id)
    .sort();

async function installedThemes(): Promise<string[]> {
  const records = (await context?.services.installs.list()) ?? [];
  return records
    .filter((record) => record.kind === "theme")
    .map((record) => record.id)
    .sort();
}

describe("the starter copy", () => {
  it("is signed by the registry key and lists every carrier theme", () => {
    const copy = starterCopy();
    expect(copy.manifest.package).toBe("official");
    expect(themeIds().length).toBeGreaterThan(80);
    const body = readFileSync(path.join(STARTER_DIR, "open-parcels-package.json"));
    const changed = Buffer.concat([body, Buffer.from(" ")]);
    const signature = readFileSync(path.join(STARTER_DIR, "open-parcels-package.json.sig"), "utf8");
    expect(() => verifyPackage(changed, signature)).toThrow(/not signed/);
  });

  it("is installed once as verified installs; an uninstalled item stays uninstalled", async () => {
    context = await createTestContext({ starterDir: STARTER_DIR });
    const { installs, themes } = context.services;
    expect(await installedThemes()).toEqual(themeIds());
    const dhl = (await installs.list()).find((record) => record.id === "carrier_dhl");
    expect(dhl).toMatchObject({
      tier: "verified",
      repository: OFFICIAL_REPOSITORY,
      autoUpdate: true,
      version: starterCopy().version,
    });
    expect(themes.available(new Set(["carrier_dhl"])).map((theme) => theme.id)).toContain(
      "carrier_dhl",
    );
    expect(themes.available(new Set()).map((theme) => theme.id)).toEqual(["default", "paper"]);
    const record = JSON.parse(
      readFileSync(path.join(context.dataDir, "installs", STARTER_RECORD), "utf8"),
    ) as { seeded: string[] };
    expect(record.seeded).toContain("theme/carrier_dhl");

    await installs.uninstall("theme", "carrier_dhl");
    await installs.start();
    expect(await installedThemes()).not.toContain("carrier_dhl");
    expect(existsSync(path.join(themes.installDir, "carrier_dhl"))).toBe(false);
  });

  it("offers a carrier's themes while their Enable theme switches are on", async () => {
    // The provider says which themes it ships; DHL & Deutsche Post ships two.
    const providers = OFFICIAL_CARRIERS.filter((p) => p.info.id === "dhl_deutsche_post");
    context = await createTestContext({ starterDir: STARTER_DIR, providers });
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

  it("refuses an item whose file does not match the signed package", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "open-parcels-starter-"));
    scratch.push(dir);
    cpSync(STARTER_DIR, dir, { recursive: true });
    const dhl = starterCopy().manifest.items.find((item) => item.id === "carrier_dhl");
    appendFileSync(path.join(dir, dhl?.folder ?? "", "theme.css"), "\n/* changed */\n");
    context = await createTestContext({ starterDir: dir });
    const installed = await installedThemes();
    expect(installed).not.toContain("carrier_dhl");
    expect(installed.length).toBe(themeIds().length - 1);
  });

  it("updates from the newest release's signed package", async () => {
    const remote = new FakeRemote();
    serveRealIndex(remote);
    remote.json(
      "https://api.github.com/repos/open-parcels/open-parcels-providers/tags?per_page=100",
      [{ name: "v9.0.0", commit: { sha: NEWER } }],
    );
    for (const file of ["open-parcels-package.json", "open-parcels-package.json.sig"]) {
      remote.files.set(RAW(NEWER, file), readFileSync(path.join(STARTER_DIR, file)));
    }
    for (const item of starterCopy().manifest.items) {
      for (const file of Object.keys(item.files)) {
        const name = `${item.folder}/${file}`;
        remote.files.set(RAW(NEWER, name), readFileSync(path.join(STARTER_DIR, name)));
      }
    }
    const root = mkdtempSync(path.join(tmpdir(), "open-parcels-starter-"));
    scratch.push(root);
    const sandboxFiles = await buildSandboxFiles(root);
    context = await createTestContext({
      starterDir: STARTER_DIR,
      fetchImpl: remote.fetch,
      sandboxFiles,
    });
    const results = await context.services.installs.updateAll();
    // Every theme and every provider of the package (providers tried in a sandbox each).
    expect(results.length).toBe(starterCopy().manifest.items.length);
    expect(results.every((result) => result.error === null)).toBe(true);
    const dhl = (await context.services.installs.list()).find((r) => r.id === "carrier_dhl");
    expect(dhl).toMatchObject({ version: "v9.0.0", commit: NEWER });
    expect(dhl?.previous?.commit).toBe(starterCopy().commit);
    // Nothing newer: one read of the tags, no package.
    const asked = remote.asked.length;
    expect(await context.services.installs.updateAll()).toEqual([]);
    expect(remote.asked.slice(asked).filter((url) => url.includes("package"))).toEqual([]);
  }, 300_000);

  it("keeps an install the newest package no longer lists, as an older server keeps dhl", async () => {
    // An older server's dhl, against a release where it became dhl_deutsche_post: the update pass
    // reports it and leaves it as it is, so the old provider keeps working at its version.
    const remote = new FakeRemote();
    serveRealIndex(remote);
    remote.json(
      "https://api.github.com/repos/open-parcels/open-parcels-providers/tags?per_page=100",
      [{ name: "v9.0.0", commit: { sha: NEWER } }],
    );
    for (const file of ["open-parcels-package.json", "open-parcels-package.json.sig"]) {
      remote.files.set(RAW(NEWER, file), readFileSync(path.join(STARTER_DIR, file)));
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
    const remote = new FakeRemote();
    serveRealIndex(remote);
    remote.json(
      "https://api.github.com/repos/open-parcels/open-parcels-providers/tags?per_page=100",
      [{ name: "v0.0.1", commit: { sha: NEWER } }],
    );
    context = await createTestContext({ starterDir: STARTER_DIR, fetchImpl: remote.fetch });
    const before = await context.services.installs.list();
    expect(await context.services.installs.updateAll()).toEqual([]);
    // The older tag is not even read: no package, no item files.
    expect(remote.asked.filter((url) => url.includes(NEWER))).toEqual([]);
    expect(await context.services.installs.list()).toEqual(before);
  });

  it("reports a newer release without a package once, not per install", async () => {
    const remote = new FakeRemote();
    serveRealIndex(remote);
    remote.json(
      "https://api.github.com/repos/open-parcels/open-parcels-providers/tags?per_page=100",
      [{ name: "v9.0.0", commit: { sha: NEWER } }],
    );
    context = await createTestContext({ starterDir: STARTER_DIR, fetchImpl: remote.fetch });
    const before = await context.services.installs.list();
    expect(await context.services.installs.updateAll()).toEqual([]);
    expect(remote.asked.filter((url) => url.includes(NEWER))).toEqual([
      RAW(NEWER, "open-parcels-package.json"),
    ]);
    expect(await context.services.installs.list()).toEqual(before);
  });
});
