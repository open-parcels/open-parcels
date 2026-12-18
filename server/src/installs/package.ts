import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { FetchLike } from "../net/guarded-fetch.js";
import { EMAIL_RULES_FILE, parseEmailRules } from "../engine/declarative.js";
import { isDeclarative, parseManifest } from "../provider/manifest.js";
import { loadTheme, type Theme } from "../themes/loader.js";
import { parseRepositoryUrl, rawFileUrl, type Repository } from "./forge.js";
import { REGISTRY_KEYS, INSTALL_KINDS } from "./registry.js";
import { getBytes } from "./remote.js";
import { parsePublicKey, verifySshSignature } from "./sshsig.js";
import type { ThemeCatalog } from "./themes.js";

/**
 * Packages (decision record 0006): a repository's `open-parcels-package.json` lists its items
 * (providers, themes, consumers, any number of each) with the SHA-256 of every file each one
 * takes, and `open-parcels-package.json.sig` is its SSH signature by the registry key (namespace
 * `open-parcels-package`). An item of the official repository installs as verified only when the
 * signature and every hash match: its themes (deploy 1) and its providers (deploy 2).
 */

const PACKAGE_FILE = "open-parcels-package.json";
const PACKAGE_NAMESPACE = "open-parcels-package";
/** The official providers repository: its signed package is the official tier. */
export const OFFICIAL_REPOSITORY = parseRepositoryUrl(
  "https://github.com/open-parcels/open-parcels-providers",
).url;

const PACKAGE_CAP = 2_000_000;
const FILE_CAP = 1_000_000;

const fileName = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/)
  .refine((name) => !name.split("/").some((part) => part === ".." || part === "."));

const itemSchema = z.strictObject({
  kind: z.enum(INSTALL_KINDS),
  id: z.string().regex(/^[a-z0-9_]{2,40}$/),
  folder: z.string().regex(/^[a-z0-9][a-z0-9_/-]{0,120}$/),
  files: z.record(fileName, z.string().regex(/^[0-9a-f]{64}$/)),
});
export type PackageItem = z.infer<typeof itemSchema>;

const packageSchema = z.strictObject({
  schema: z.literal(1),
  package: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  name: z.string().min(1).max(100),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  items: z.array(itemSchema),
});
export type PackageManifest = z.infer<typeof packageSchema>;

export class PackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageError";
  }
}

/** The package manifest, when `signature` is the registry key's over exactly these bytes. */
export function verifyPackage(
  body: Buffer,
  signature: string,
  keys: readonly string[] = REGISTRY_KEYS,
): PackageManifest {
  if (!verifySshSignature(body, signature, PACKAGE_NAMESPACE, keys.map(parsePublicKey))) {
    throw new PackageError("the package manifest is not signed by a known key");
  }
  const parsed = packageSchema.safeParse(JSON.parse(body.toString("utf8")));
  if (!parsed.success) throw new PackageError("the package manifest is not valid");
  return parsed.data;
}

/** The signed package manifest of a repository at a commit. */
export async function fetchPackage(
  fetch: FetchLike,
  repo: Repository,
  commit: string,
  keys?: readonly string[],
): Promise<PackageManifest> {
  const body = await getBytes(fetch, rawFileUrl(repo, commit, PACKAGE_FILE), PACKAGE_CAP);
  const signature = await getBytes(fetch, rawFileUrl(repo, commit, `${PACKAGE_FILE}.sig`), 10_000);
  return verifyPackage(body, signature.toString("utf8"), keys);
}

/** Downloads every file of a package item at a commit. */
export async function fetchItemFiles(
  fetch: FetchLike,
  repo: Repository,
  commit: string,
  item: PackageItem,
): Promise<ReadonlyMap<string, Buffer>> {
  const files = new Map<string, Buffer>();
  for (const name of Object.keys(item.files)) {
    const url = rawFileUrl(repo, commit, `${item.folder}/${name}`);
    files.set(name, await getBytes(fetch, url, FILE_CAP));
  }
  return files;
}

/** Every file of the item, each matching its hash in the signed package. */
function checkFiles(item: PackageItem, files: ReadonlyMap<string, Buffer>): void {
  for (const [name, hash] of Object.entries(item.files)) {
    const body = files.get(name);
    if (body === undefined || createHash("sha256").update(body).digest("hex") !== hash) {
      throw new PackageError(`${item.id}: ${name} does not match the signed package`);
    }
  }
}

/**
 * Whether `<root>/<id>/` already holds exactly the item's signed files, so a new release that did
 * not change it needs no download and no trial run (AU-1-41).
 */
export function installedUnchanged(root: string, item: PackageItem): boolean {
  const dir = path.join(root, item.id);
  try {
    const present = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"),
      );
    const names = Object.keys(item.files);
    if (present.length !== names.length) return false;
    return names.every(
      (name) =>
        createHash("sha256")
          .update(readFileSync(path.join(dir, name)))
          .digest("hex") === item.files[name],
    );
  } catch {
    return false;
  }
}

/** Writes the item's files into a new staging folder under `root`; returns the folder. */
function stage(root: string, item: PackageItem, files: ReadonlyMap<string, Buffer>): string {
  const staging = path.join(root, `.staging-${randomBytes(6).toString("hex")}`);
  for (const name of Object.keys(item.files)) {
    const target = path.join(staging, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, files.get(name) ?? Buffer.alloc(0));
  }
  return staging;
}

/**
 * A provider item as installed: its name and the SHA-256 of its code, or of a declarative
 * provider's email rules (for the blocklist).
 */
export interface PlacedProvider {
  readonly name: string;
  readonly digest: string;
}

/**
 * Installs a provider item of a verified package into `<root>/<id>/` (decision record 0006):
 * every file must match its hash; with `check`, the new files must also start in a sandbox of
 * their own before they replace the installed ones (a first install of the official set skips it: the shared child
 * describes every provider when it starts, and one that fails stays off).
 */
export async function placePackageProvider(
  root: string,
  item: PackageItem,
  files: ReadonlyMap<string, Buffer>,
  check?: (id: string, folder: string) => Promise<void>,
): Promise<PlacedProvider> {
  if (item.kind !== "provider") throw new PackageError(`${item.id} is no provider`);
  checkFiles(item, files);
  const raw: unknown = JSON.parse(
    files.get("open-parcels-provider.json")?.toString("utf8") ?? "{}",
  );
  const manifest = parseManifest(raw, item.folder);
  if (manifest.id !== item.id) throw new PackageError(`${item.folder} is provider ${manifest.id}`);
  // A declarative provider has its email rules where a code provider has its bundle; the digest
  // the blocklist names is theirs.
  const declarative = isDeclarative(manifest);
  const code = files.get(declarative ? EMAIL_RULES_FILE : "provider.mjs");
  if (code === undefined) {
    throw new PackageError(`${item.id} has no ${declarative ? EMAIL_RULES_FILE : "provider.mjs"}`);
  }
  if (declarative && files.has("provider.mjs")) {
    throw new PackageError(`${item.id} is a declarative provider with code`);
  }
  if (declarative) parseEmailRules(code, `${item.folder}/${EMAIL_RULES_FILE}`);
  mkdirSync(root, { recursive: true });
  const staging = stage(root, item, files);
  try {
    await check?.(item.id, staging);
    const target = path.join(root, item.id);
    rmSync(target, { recursive: true, force: true });
    renameSync(staging, target);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return { name: manifest.name, digest: createHash("sha256").update(code).digest("hex") };
}

/**
 * Installs a theme item of a verified package: every file must match its hash, the theme loader's
 * checks must pass, then the folder replaces `<data>/installs/themes/<id>/`. Returns the theme.
 */
export function placePackageTheme(
  themes: ThemeCatalog,
  item: PackageItem,
  files: ReadonlyMap<string, Buffer>,
): Theme {
  if (item.kind !== "theme") throw new PackageError(`${item.id} is no theme`);
  checkFiles(item, files);
  const root = themes.installDir;
  const staging = stage(root, item, files);
  try {
    const theme = loadTheme(staging, themes.defaultTheme);
    if (theme.id !== item.id) throw new PackageError(`${item.folder} is theme ${theme.id}`);
    const target = path.join(root, item.id);
    rmSync(target, { recursive: true, force: true });
    renameSync(staging, target);
    return theme;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
