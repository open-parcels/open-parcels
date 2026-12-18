import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installedUnchanged, type PackageItem } from "../../src/installs/package.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/* A made-up provider item with two files, one in a sub-folder. */
const item: PackageItem = {
  kind: "provider",
  id: "made_up",
  folder: "providers/made_up",
  files: { "provider.mjs": sha("code"), "i18n/en.json": sha("{}") },
};

let root = "";
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function installed(files: Record<string, string>): void {
  root = mkdtempSync(path.join(tmpdir(), "op-unchanged-"));
  for (const [name, body] of Object.entries(files)) {
    const file = path.join(root, item.id, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
}

describe("an official item a new release did not change (AU-1-41)", () => {
  it("counts as unchanged when every signed file matches and nothing else is there", () => {
    installed({ "provider.mjs": "code", "i18n/en.json": "{}" });
    expect(installedUnchanged(root, item)).toBe(true);
  });

  it("counts as changed when a file differs, is missing or is extra, or nothing is installed", () => {
    installed({ "provider.mjs": "new code", "i18n/en.json": "{}" });
    expect(installedUnchanged(root, item)).toBe(false);
    rmSync(root, { recursive: true, force: true });
    installed({ "provider.mjs": "code" });
    expect(installedUnchanged(root, item)).toBe(false);
    rmSync(root, { recursive: true, force: true });
    installed({ "provider.mjs": "code", "i18n/en.json": "{}", "extra.js": "" });
    expect(installedUnchanged(root, item)).toBe(false);
    expect(installedUnchanged(root, { ...item, id: "not_there" })).toBe(false);
  });
});
