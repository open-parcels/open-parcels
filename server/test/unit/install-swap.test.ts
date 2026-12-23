import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { recoverSwaps, swapIn } from "../../src/installs/swap.js";

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(root: string, name: string, content: string): string {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "file"), content);
  return dir;
}

function root(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "open-parcels-swap-"));
  scratch.push(dir);
  return dir;
}

describe("swapping an install folder (AU-1-89)", () => {
  it("puts the new folder in place of the old one, or where none was", () => {
    const dir = root();
    const target = folder(dir, "demo", "old");
    swapIn(folder(dir, ".staging-a", "new"), target);
    expect(readFileSync(path.join(target, "file"), "utf8")).toBe("new");
    swapIn(folder(dir, ".staging-b", "first"), path.join(dir, "fresh"));
    expect(readFileSync(path.join(dir, "fresh", "file"), "utf8")).toBe("first");
    expect(existsSync(path.join(dir, ".staging-a"))).toBe(false);
  });

  it("after a crash, puts back a folder set aside with nothing in its place", () => {
    const dir = root();
    // Crashed between the two renames: the old one is aside, the new one still staged.
    folder(dir, ".replaced-0123456789ab-demo", "old");
    folder(dir, ".staging-c", "new");
    // Crashed after both renames: the old one aside, the new one in place.
    folder(dir, ".replaced-ba9876543210-other", "old");
    folder(dir, "other", "new");
    recoverSwaps(dir);
    expect(readFileSync(path.join(dir, "demo", "file"), "utf8")).toBe("old");
    expect(readFileSync(path.join(dir, "other", "file"), "utf8")).toBe("new");
    expect(existsSync(path.join(dir, ".staging-c"))).toBe(false);
    expect(existsSync(path.join(dir, ".replaced-ba9876543210-other"))).toBe(false);
    expect(() => {
      recoverSwaps(path.join(dir, "missing"));
    }).not.toThrow();
  });
});
