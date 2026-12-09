/**
 * Lays out the official providers of an `open-parcels/open-parcels-providers` checkout for the
 * server's tests (`docs/official-providers-repo.md`, decision record 0007). Nothing of it reaches
 * the image: a server installs the official providers and themes from the repository's releases.
 *
 * The checkout is `OPENPARCELS_PROVIDERS_DIR`, else `open-parcels-providers` next to this
 * repository. Every provider folder its repo manifest lists is laid out where the tests use it:
 *   providers/<name>/          -> server/src/carriers/<name>/        (sources, manifest, email rules)
 *   providers/<name>/test/     -> server/test/carriers/<name>/       (its tests)
 *   providers/<name>/fixtures/ -> server/test/fixtures/<kind>/<name>/ (made-up fixtures)
 *   open-parcels-package.json(.sig) and the files of the items it lists
 *                              -> server/test/official-release/      (served as a release by the
 *                                                                    install tests)
 * These paths are git-ignored: the providers repository is the only source. The gate lays out a
 * checkout of the providers' newest release tag; a provider developer points it at their working
 * copy. Run it after `npm ci` and whenever the checkout changed: `npm run providers`.
 *
 * Runs on plain Node (type stripping), before anything is compiled: node: built-ins only.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

/** Server folders that stay in this repo: the demo providers (made-up data, used by tests). */
const KEPT_CARRIERS = new Set(["demo", "demo_shop"]);
/** The release the install tests serve (`test/installs/official-release.ts`). */
const RELEASE = path.join("test", "official-release");
/** The signed package manifest of the providers repository (`installs/package.ts`). */
const PACKAGE = "open-parcels-package.json";

interface Entry {
  readonly id: string;
  readonly folder: string;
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
  rmSync(path.join(serverDir, RELEASE), { recursive: true, force: true });
  // Left by servers before decision record 0007, which carried a starter copy.
  rmSync(path.join(serverDir, "starter"), { recursive: true, force: true });
}

/** The signed package manifest's items: the folder and the files each takes. */
function packageItems(root: string): readonly { folder: string; files: readonly string[] }[] {
  const raw: unknown = JSON.parse(readFileSync(path.join(root, PACKAGE), "utf8"));
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items)) throw new Error(`${PACKAGE} lists no items`);
  return items.map((item: unknown) => {
    const { folder, files } = item as { folder?: unknown; files?: unknown };
    const names = typeof files === "object" && files !== null ? Object.keys(files) : [];
    const bad = (name: string) => name.split("/").some((part) => part === ".." || part === "");
    if (typeof folder !== "string" || bad(folder) || names.some(bad)) {
      throw new Error(`${PACKAGE} has a bad item`);
    }
    return { folder, files: names };
  });
}

/** The signed package manifest and the files of every item it lists, at their repository paths. */
function layOutRelease(serverDir: string, root: string): void {
  const release = path.join(serverDir, RELEASE);
  mkdirSync(release, { recursive: true });
  for (const file of [PACKAGE, `${PACKAGE}.sig`]) {
    cpSync(path.join(root, file), path.join(release, file));
  }
  for (const { folder, files } of packageItems(root)) {
    for (const file of files) {
      mkdirSync(path.dirname(path.join(release, folder, file)), { recursive: true });
      cpSync(path.join(root, folder, file), path.join(release, folder, file));
    }
  }
}

function layOut(serverDir: string, root: string): number {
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
      // Sources only: the bundle and the translations reach the tests as the release.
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
  layOutRelease(serverDir, root);
  const carriers = path.join(serverDir, "src", "carriers");
  cpSync(path.join(root, "open-parcels-repo.json"), path.join(carriers, "open-parcels-repo.json"));
  return entries.length;
}

function main(): void {
  const serverDir = path.resolve(import.meta.dirname, "..", "..");
  const given = process.env["OPENPARCELS_PROVIDERS_DIR"];
  const root = path.resolve(
    given !== undefined && given !== ""
      ? given
      : path.join(serverDir, "..", "..", "open-parcels-providers"),
  );
  if (!existsSync(path.join(root, "open-parcels-repo.json"))) {
    process.stderr.write(
      `No open-parcels-providers checkout at ${root}: clone it next to this repository or set ` +
        "OPENPARCELS_PROVIDERS_DIR. The tests need it (decision record 0007).\n",
    );
    process.exit(1);
  }
  const count = layOut(serverDir, root);
  process.stdout.write(`laid out ${String(count)} providers from ${root}\n`);
}

main();
