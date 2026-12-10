import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OFFICIAL_CARRIERS } from "../official-carriers.js";
import { EMAIL_RULES_FILE } from "../../src/engine/declarative.js";
import { isDeclarative } from "../../src/provider/manifest.js";
import { parseRepoManifest } from "../../src/provider/repo-manifest.js";

/** Laid out from an open-parcels-providers checkout by `npm run providers`. */
const CARRIERS = new URL("../../src/carriers/", import.meta.url);
/** The demo providers live in the server (made-up data), not in the providers repo. */
const SERVER_PROVIDERS = ["demo", "demo_shop"];

function vendored() {
  const raw: unknown = JSON.parse(
    readFileSync(new URL("open-parcels-repo.json", CARRIERS), "utf8"),
  );
  return parseRepoManifest(raw, "open-parcels-providers").providers;
}

describe("the official providers laid out from open-parcels-providers", () => {
  it("registers every provider the repo manifest lists, and no other", () => {
    const listed = vendored().map((entry) => entry.id);
    const registered = OFFICIAL_CARRIERS.map((provider) => provider.manifest.id).filter(
      (id) => !SERVER_PROVIDERS.includes(id),
    );
    expect([...registered].sort()).toEqual([...listed].sort());
  });

  it("lays out exactly the listed folders: code with its sources, declarative with its rules", () => {
    const entries = vendored();
    const folders = readdirSync(CARRIERS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !SERVER_PROVIDERS.includes(entry.name))
      .map((entry) => entry.name);
    expect(folders.sort()).toEqual(entries.map((entry) => entry.folder.slice(10)).sort());
    for (const entry of entries) {
      expect(entry.folder).toMatch(/^providers\//);
      const files = readdirSync(new URL(`${entry.folder.slice(10)}/`, CARRIERS));
      const declarative = OFFICIAL_CARRIERS.find((p) => p.info.id === entry.id)?.manifest;
      expect(entry.kind === "declarative", entry.id).toBe(
        declarative !== undefined && isDeclarative(declarative),
      );
      if (entry.kind === "code") expect(files, entry.id).toContain("index.ts");
      else expect(files.sort(), entry.id).toEqual([EMAIL_RULES_FILE, "open-parcels-provider.json"]);
    }
  });
});
