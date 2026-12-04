/**
 * Unpacks the built-in providers from the pinned release of `open-parcels/open-parcels-providers`
 * (`docs/official-providers-repo.md`). The release is vendored as
 * `server/vendor/open-parcels-providers-<version>.tgz` and pinned by `openParcelsProviders` in
 * `server/package.json` (version and SHA-256); a tarball with another digest is refused.
 *
 * Every provider folder the repo manifest lists is laid out where the server builds and tests it:
 *   providers/<name>/          -> server/src/carriers/<name>/        (sources, manifest, email rules;
 *                                                                    for the tests only)
 *   providers/<name>/test/     -> server/test/carriers/<name>/       (its tests)
 *   providers/<name>/fixtures/ -> server/test/fixtures/<kind>/<name>/ (made-up fixtures)
 *   open-parcels-package.json(.sig) and the files of the items it lists
 *                              -> server/starter/                    (the starter copy)
 * Nothing of it is built in: the image keeps the providers (manifest, bundle, translations) and
 * the themes as a starter copy, installed once into the data folder as verified installs that
 * update from the repository (decision record 0006). The sources serve the tests.
 * `server/starter/open-parcels-starter.json` names the repository, version and commit they are of.
 * These paths are git-ignored: the providers repo is the only source. `npm ci` runs this
 * (root `postinstall`); `OPENPARCELS_PROVIDERS_DIR=<checkout>` lays out a local checkout of the
 * providers repo instead, to work on providers against this server.
 *
 * Runs on plain Node (type stripping), before anything is compiled: node: built-ins only.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";

/** Server folders that stay in this repo: the demo providers (made-up data, used by tests). */
const KEPT_CARRIERS = new Set(["demo", "demo_shop"]);
/** The starter copy: installed once into the data folder (`installs/starter.ts`). */
const STARTER = "starter";
/** The signed package manifest of the providers repository (`installs/package.ts`). */
const PACKAGE = "open-parcels-package.json";
const ORIGIN = "open-parcels-starter.json";
const REPOSITORY = "https://github.com/open-parcels/open-parcels-providers";
const STAMP = ".providers-release";

interface Pin {
  readonly version: string;
  readonly sha256: string;
}

interface Entry {
  readonly id: string;
  readonly folder: string;
}

function readPin(serverDir: string): Pin {
  const raw: unknown = JSON.parse(readFileSync(path.join(serverDir, "package.json"), "utf8"));
  const pin = (raw as { openParcelsProviders?: Partial<Pin> }).openParcelsProviders;
  if (typeof pin?.version !== "string" || typeof pin.sha256 !== "string") {
    throw new Error("server/package.json has no openParcelsProviders { version, sha256 }");
  }
  return { version: pin.version, sha256: pin.sha256 };
}

function readEntries(root: string): readonly Entry[] {
  const raw: unknown = JSON.parse(readFileSync(path.join(root, "open-parcels-repo.json"), "utf8"));
  const listed = (raw as { providers?: unknown }).providers;
  if (!Array.isArray(listed)) throw new Error("the repo manifest lists no providers");
  return listed.map((entry: unknown) => {
    const { id, folder } = entry as Partial<Entry>;
    if (typeof id !== "string" || !/^[a-z0-9_]{2,40}$/.test(id)) {
      throw new Error(`bad id ${String(id)}`);
    }
    if (typeof folder !== "string" || !/^[a-z0-9][a-z0-9_/-]{0,120}$/.test(folder)) {
      throw new Error(`bad folder for ${id}`);
    }
    if (folder.split("/").includes("..")) throw new Error(`bad folder for ${id}`);
    return { id, folder };
  });
}

/** Removes everything a previous run laid out, and nothing else. */
function clean(serverDir: string): void {
  const carriers = path.join(serverDir, "src", "carriers");
  for (const name of existsSync(carriers) ? readdirSync(carriers) : []) {
    if (!KEPT_CARRIERS.has(name)) rmSync(path.join(carriers, name), { recursive: true });
  }
  const tests = path.join(serverDir, "test", "carriers");
  for (const entry of existsSync(tests) ? readdirSync(tests, { withFileTypes: true }) : []) {
    if (entry.isDirectory()) rmSync(path.join(tests, entry.name), { recursive: true });
  }
  rmSync(path.join(serverDir, "test", "fixtures"), { recursive: true, force: true });
  rmSync(path.join(serverDir, STARTER), { recursive: true, force: true });
}

/** What the starter copy is: the repository, version and commit it was taken from. */
interface StarterOrigin {
  readonly repository: string;
  readonly version: string;
  readonly commit: string;
}

/** The signed package manifest's items: kind, id, folder and the files it takes. */
function packageItems(root: string): readonly (Entry & { readonly files: readonly string[] })[] {
  const raw: unknown = JSON.parse(readFileSync(path.join(root, PACKAGE), "utf8"));
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items)) throw new Error(`${PACKAGE} lists no items`);
  return items.map((item: unknown) => {
    const { id, folder, files } = item as { id?: unknown; folder?: unknown; files?: unknown };
    const names = typeof files === "object" && files !== null ? Object.keys(files) : [];
    const bad = (name: string) => name.split("/").some((part) => part === ".." || part === "");
    if (typeof id !== "string" || typeof folder !== "string" || bad(folder) || names.some(bad)) {
      throw new Error(`${PACKAGE} has a bad item`);
    }
    return { id, folder, files: names };
  });
}

/**
 * The starter copy: the signed package manifest and the files of every item it lists, at the
 * same paths as in the repository, and where they come from. Nothing else of a theme's folder.
 */
function layOutStarter(serverDir: string, root: string, origin: StarterOrigin): number {
  const starter = path.join(serverDir, STARTER);
  mkdirSync(starter, { recursive: true });
  for (const file of [PACKAGE, `${PACKAGE}.sig`]) {
    cpSync(path.join(root, file), path.join(starter, file));
  }
  const items = packageItems(root);
  for (const { folder, files } of items) {
    for (const file of files) {
      mkdirSync(path.dirname(path.join(starter, folder, file)), { recursive: true });
      cpSync(path.join(root, folder, file), path.join(starter, folder, file));
    }
  }
  writeFileSync(path.join(starter, ORIGIN), `${JSON.stringify(origin, null, 2)}\n`);
  return items.length;
}

function layOut(serverDir: string, root: string, stamp: string, origin: StarterOrigin): number {
  const entries = readEntries(root);
  clean(serverDir);
  for (const { folder } of entries) {
    const name = path.basename(folder);
    if (KEPT_CARRIERS.has(name)) throw new Error(`${name} is a server provider`);
    const from = path.join(root, folder);
    if (!existsSync(path.join(from, "open-parcels-provider.json"))) {
      throw new Error(`${folder} has no open-parcels-provider.json`);
    }
    cpSync(from, path.join(serverDir, "src", "carriers", name), {
      recursive: true,
      // Sources only: the bundle and the translations reach the server as the starter copy.
      filter: (file) => {
        const rel = path.relative(from, file).split(path.sep)[0];
        return !["test", "fixtures", "i18n", "provider.mjs"].includes(rel ?? "");
      },
    });
    const test = path.join(from, "test");
    if (existsSync(test)) {
      cpSync(test, path.join(serverDir, "test", "carriers", name), { recursive: true });
    }
    const fixtures = path.join(from, "fixtures");
    for (const kind of existsSync(fixtures) ? readdirSync(fixtures) : []) {
      cpSync(path.join(fixtures, kind), path.join(serverDir, "test", "fixtures", kind, name), {
        recursive: true,
      });
    }
  }
  layOutStarter(serverDir, root, origin);
  const carriers = path.join(serverDir, "src", "carriers");
  cpSync(path.join(root, "open-parcels-repo.json"), path.join(carriers, "open-parcels-repo.json"));
  writeFileSync(path.join(carriers, STAMP), `${stamp}\n`);
  return entries.length;
}

/** Whether every folder the laid-out repo manifest lists is there (a copy may have lost some). */
function complete(carriers: string): boolean {
  if (!existsSync(path.join(carriers, "open-parcels-repo.json"))) return false;
  return readEntries(carriers).every(({ folder }) =>
    existsSync(path.join(carriers, path.basename(folder), "open-parcels-provider.json")),
  );
}

/** The commit `git archive` wrote into the tarball's first (pax global) header. */
function tarCommit(tarball: string): string {
  const header = gunzipSync(readFileSync(tarball)).subarray(0, 1024).toString("latin1");
  const commit = /comment=([0-9a-f]{40})\n/u.exec(header)?.[1];
  if (commit === undefined) throw new Error(`${path.basename(tarball)} names no commit`);
  return commit;
}

/** The commit of a local checkout (`OPENPARCELS_PROVIDERS_DIR`). */
function checkoutCommit(root: string): string {
  return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

function fromRelease(serverDir: string): string {
  const pin = readPin(serverDir);
  const tarball = path.join(serverDir, "vendor", `open-parcels-providers-${pin.version}.tgz`);
  const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");
  if (digest !== pin.sha256) {
    throw new Error(`${path.basename(tarball)} has SHA-256 ${digest}, pinned is ${pin.sha256}`);
  }
  const stamp = `${pin.version} ${digest}`;
  const stampFile = path.join(serverDir, "src", "carriers", STAMP);
  if (
    existsSync(stampFile) &&
    readFileSync(stampFile, "utf8").trim() === stamp &&
    complete(path.join(serverDir, "src", "carriers")) &&
    existsSync(path.join(serverDir, STARTER, ORIGIN))
  ) {
    return `providers ${pin.version} already laid out`;
  }
  const temp = mkdtempSync(path.join(tmpdir(), "open-parcels-providers-"));
  try {
    execFileSync("tar", ["-xzf", tarball, "-C", temp]);
    const origin = { repository: REPOSITORY, version: pin.version, commit: tarCommit(tarball) };
    const count = layOut(serverDir, path.join(temp, "open-parcels-providers"), stamp, origin);
    return `laid out ${String(count)} providers from open-parcels-providers ${pin.version}`;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function main(): void {
  const serverDir = path.resolve(import.meta.dirname, "..", "..");
  const local = process.env["OPENPARCELS_PROVIDERS_DIR"];
  if (local !== undefined && local !== "") {
    const root = path.resolve(local);
    const origin = { repository: REPOSITORY, version: "local", commit: checkoutCommit(root) };
    const count = layOut(serverDir, root, `dir ${root}`, origin);
    process.stdout.write(`laid out ${String(count)} providers from ${root}\n`);
    return;
  }
  mkdirSync(path.join(serverDir, "src", "carriers"), { recursive: true });
  process.stdout.write(`${fromRelease(serverDir)}\n`);
}

main();
