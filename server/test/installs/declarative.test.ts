import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { loadRules } from "open-parcels-rules";
import { systemClock } from "../../src/clock.js";
import {
  declarativeProvider,
  EMAIL_RULES_FILE,
  readEmailRules,
} from "../../src/engine/declarative.js";
import { ProviderRegistry } from "../../src/engine/registry.js";
import { OfficialProviders } from "../../src/installs/official.js";
import { placePackageProvider, type PackageItem } from "../../src/installs/package.js";
import { EmailRuleReader } from "../../src/mail/rule-reader.js";
import { EmailRouter } from "../../src/mail/routing.js";
import { toMailInput } from "../../src/mail/watcher.js";
import { parseManifest } from "../../src/provider/manifest.js";

/*
 * Declarative providers (`docs/provider-manifest-and-sandbox.md` §1): a manifest and
 * `email-rules.json`, no code. Zalando is one of the official ones, laid out by `npm run providers`.
 */

const ZALANDO = path.join(import.meta.dirname, "..", "..", "src", "carriers", "zalando");
const FIXTURES = path.join(import.meta.dirname, "..", "fixtures", "email", "zalando");
const MANIFEST = "open-parcels-provider.json";

const read = (file: string): Buffer => readFileSync(path.join(ZALANDO, file));
const sha = (body: Buffer): string => createHash("sha256").update(body).digest("hex");

function item(files: Record<string, Buffer>): PackageItem {
  return {
    kind: "provider",
    id: "zalando",
    folder: "providers/zalando",
    files: Object.fromEntries(Object.entries(files).map(([name, body]) => [name, sha(body)])),
  };
}

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "op-declarative-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("a declarative provider's manifest", () => {
  const manifest = (): Record<string, unknown> =>
    JSON.parse(read(MANIFEST).toString("utf8")) as Record<string, unknown>;

  it("has no connections and asks for nothing but its senders' emails", () => {
    expect(parseManifest(manifest(), "zalando").provides.connections).toEqual([]);
    const without = { ...manifest() };
    delete without["email"];
    expect(() => parseManifest(without, "test")).toThrow(/reads email/);
    const permissions = (manifest()["permissions"] ?? {}) as Record<string, unknown>;
    const reaching = {
      ...manifest(),
      permissions: { ...permissions, network: [{ host: "zalando.de", reason: "None at all." }] },
    };
    expect(() => parseManifest(reaching, "test")).toThrow(/reaches no host/);
    const live = { ...manifest(), provides: { connections: [], live: true, fallback: false } };
    expect(() => parseManifest(live, "test")).toThrow(/neither live/);
  });

  it("registers with its rules and nothing to sign in to", () => {
    const provider = declarativeProvider(
      parseManifest(manifest(), "zalando"),
      readEmailRules(ZALANDO),
    );
    expect(provider.info.connectionKinds).toEqual([]);
    expect(provider.canTrack || provider.canFetchAccount || provider.canParseEmail).toBe(false);
    expect(provider.emailRules?.map((rule) => rule.id)).toEqual([
      "order-zalando",
      "parcel-zalando",
    ]);
  });
});

describe("installing a declarative provider from the signed package", () => {
  it("places its manifest and rules; the digest is that of its rules", async () => {
    const root = tempDir();
    const files = { [MANIFEST]: read(MANIFEST), [EMAIL_RULES_FILE]: read(EMAIL_RULES_FILE) };
    const placed = await placePackageProvider(root, item(files), new Map(Object.entries(files)));
    expect(placed).toEqual({ name: "Zalando", digest: sha(read(EMAIL_RULES_FILE)) });
    expect(readdirSync(path.join(root, "zalando")).sort()).toEqual([EMAIL_RULES_FILE, MANIFEST]);
  });

  it("refuses one without rules, with code, or with rules that do not compile", async () => {
    const root = tempDir();
    const place = (files: Record<string, Buffer>) =>
      placePackageProvider(root, item(files), new Map(Object.entries(files)));
    await expect(place({ [MANIFEST]: read(MANIFEST) })).rejects.toThrow(/email-rules\.json/);
    await expect(
      place({
        [MANIFEST]: read(MANIFEST),
        [EMAIL_RULES_FILE]: read(EMAIL_RULES_FILE),
        "provider.mjs": Buffer.from("export default {};"),
      }),
    ).rejects.toThrow(/with code/);
    const broken = Buffer.from(JSON.stringify([{ id: "order-zalando", kind: "order" }]));
    await expect(place({ [MANIFEST]: read(MANIFEST), [EMAIL_RULES_FILE]: broken })).rejects.toThrow(
      /schema/,
    );
  });
});

describe("the official declarative providers", () => {
  it("run in the core without a sandbox, even where the sandbox cannot start", async () => {
    const dir = tempDir();
    const registry = new ProviderRegistry([]);
    const missing = pathToFileURL(path.join(dir, "missing.js"));
    const official = new OfficialProviders({
      dir,
      files: {
        child: missing,
        guest: missing,
        installedGuest: missing,
        officialGuest: missing,
        readable: [],
      },
      clock: systemClock,
      logger: pino({ level: "silent" }),
      registry,
    });
    expect(await official.serve(new Map([["zalando", ZALANDO]]))).toEqual([]);
    expect(official.running).toEqual(["zalando"]);
    expect(registry.get("zalando")?.emailRules).not.toBeNull();
    const broken = tempDir();
    writeFileSync(path.join(broken, MANIFEST), read(MANIFEST));
    writeFileSync(path.join(broken, EMAIL_RULES_FILE), "[]");
    expect(await official.serve(new Map([["zalando", broken]]))).toEqual(["zalando"]);
    expect(registry.get("zalando")).toBeUndefined();
    official.stop();
  });

  it("keep a provider registered while a restart replaces it (AU-1-4)", async () => {
    const dir = tempDir();
    const removed: string[] = [];
    const registry = new (class extends ProviderRegistry {
      override remove(id: string): void {
        removed.push(id);
        super.remove(id);
      }
    })([]);
    const missing = pathToFileURL(path.join(dir, "missing.js"));
    const official = new OfficialProviders({
      dir,
      files: {
        child: missing,
        guest: missing,
        installedGuest: missing,
        officialGuest: missing,
        readable: [],
      },
      clock: systemClock,
      logger: pino({ level: "silent" }),
      registry,
    });
    await official.serve(new Map([["zalando", ZALANDO]]));
    await official.serve(new Map([["zalando", ZALANDO]]));
    expect(removed).toEqual([]);
    expect(registry.get("zalando")).toBeDefined();
    official.stop();
    expect(removed).toEqual(["zalando"]);
  });

  it("read their shop's email in full, so the shared rules never read it too", async () => {
    const zalando = declarativeProvider(
      parseManifest(JSON.parse(read(MANIFEST).toString("utf8")), "zalando"),
      readEmailRules(ZALANDO),
    );
    const router = new EmailRouter({
      providers: () => [zalando],
      enabled: () => true,
      ruleReader: new EmailRuleReader(loadRules(), "UTC"),
      clock: systemClock,
      logger: pino({ level: "silent" }),
    });
    const raw = readFileSync(path.join(FIXTURES, "zalando-order.eml"));
    const mail = await toMailInput(raw, null, new Date("2027-01-01T00:00:00Z"));
    const options = { checkSenders: false, mutedProviders: [] };
    const found = await router.read("inbox", mail, options);
    expect(found?.orders.map(({ order }) => [order.shop, order.orderNumber])).toEqual([
      ["zalando", "10101234567890"],
    ]);
    // The shared rules no longer know the shop: only the provider reads it.
    expect(loadRules().mailRules.some((rule) => rule.id === "order-zalando")).toBe(false);
    // Switched off in this inbox, the email goes to the shared rules as an unknown sender's.
    expect(
      await router.read("inbox", mail, { ...options, mutedProviders: ["zalando"] }),
    ).toBeNull();
  });
});
