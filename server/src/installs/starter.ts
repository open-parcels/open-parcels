import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  OFFICIAL_REPOSITORY,
  PACKAGE_FILE,
  placePackageTheme,
  verifyPackage,
  type PackageItem,
  type PackageManifest,
} from "./package.js";
import type { Theme } from "../themes/loader.js";
import type { ThemeCatalog } from "./themes.js";

/**
 * The starter copy (decision record 0006): the image carries the official repository's signed
 * package and its items' files (`server/starter/`, laid out by `npm run providers`). Each item is
 * installed once into the data folder, without network, as a verified install of the official
 * repository; from then on it updates like any verified install. `<data>/installs/starter.json`
 * records the ids seeded, so an item the user uninstalled never comes back, and an id that is new
 * in a later starter copy is seeded once. A server from before 0006 has no such file: its first
 * start installs the whole starter copy, which is its migration.
 */

export const STARTER_RECORD = "starter.json";
const ORIGIN_FILE = "open-parcels-starter.json";

const originSchema = z.object({
  repository: z.string(),
  version: z.string().min(1).max(40),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
});

const recordSchema = z.strictObject({
  schema: z.literal(1),
  seeded: z.array(z.string().regex(/^[a-z]+\/[a-z0-9_]{2,40}$/)),
});

export interface StarterCopy {
  readonly manifest: PackageManifest;
  readonly version: string;
  readonly commit: string;
  readonly dir: string;
}

/** The image's starter copy, verified; null when there is none (sources without a layout). */
export function readStarterCopy(dir: string, keys?: readonly string[]): StarterCopy | null {
  const file = path.join(dir, PACKAGE_FILE);
  if (!existsSync(file)) return null;
  const manifest = verifyPackage(readFileSync(file), readFileSync(`${file}.sig`, "utf8"), keys);
  const origin = originSchema.parse(JSON.parse(readFileSync(path.join(dir, ORIGIN_FILE), "utf8")));
  if (origin.repository !== OFFICIAL_REPOSITORY) {
    throw new Error(`the starter copy is of ${origin.repository}`);
  }
  const version = /^\d/.test(origin.version) ? `v${origin.version}` : origin.version;
  return { manifest, version, commit: origin.commit, dir };
}

/** The ids already seeded (`kind/id`). */
export function readSeeded(installsDir: string): Set<string> {
  const file = path.join(installsDir, STARTER_RECORD);
  if (!existsSync(file)) return new Set();
  return new Set(recordSchema.parse(JSON.parse(readFileSync(file, "utf8"))).seeded);
}

export function writeSeeded(installsDir: string, seeded: ReadonlySet<string>): void {
  const file = path.join(installsDir, STARTER_RECORD);
  const body = { schema: 1, seeded: [...seeded].sort() };
  writeFileSync(`${file}.tmp`, `${JSON.stringify(body, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export const seedKey = (item: Pick<PackageItem, "kind" | "id">): string =>
  `${item.kind}/${item.id}`;

/** Installs one theme of the starter copy from the image's files, checked against the package. */
export function placeStarterTheme(
  themes: ThemeCatalog,
  copy: StarterCopy,
  item: PackageItem,
): Theme {
  const files = new Map(
    Object.keys(item.files).map((name) => [
      name,
      readFileSync(path.join(copy.dir, item.folder, name)),
    ]),
  );
  return placePackageTheme(themes, item, files);
}
