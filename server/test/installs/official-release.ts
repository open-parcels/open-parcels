import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { verifyPackage, type PackageManifest } from "../../src/installs/package.js";
import type { FakeRemote } from "./fake-remote.js";

/**
 * The official repository's release as the tests serve it (decision record 0007): the signed
 * package and its items' files, laid out from an open-parcels-providers checkout by
 * `npm run providers`. Never part of the image.
 */
export const RELEASE_DIR = fileURLToPath(new URL("../official-release/", import.meta.url));

export const TAGS_URL =
  "https://api.github.com/repos/open-parcels/open-parcels-providers/tags?per_page=100";

export const RAW = (commit: string, file: string): string =>
  `https://raw.githubusercontent.com/open-parcels/open-parcels-providers/${commit}/${file}`;

/** The laid-out release's signed package (signature checked). */
export function releaseManifest(): PackageManifest {
  const file = path.join(RELEASE_DIR, "open-parcels-package.json");
  return verifyPackage(readFileSync(file), readFileSync(`${file}.sig`, "utf8"));
}

/** Serves the laid-out release as the official repository's newest tag `name` at `commit`. */
export function serveOfficialRelease(remote: FakeRemote, name: string, commit: string): void {
  remote.json(TAGS_URL, [{ name, commit: { sha: commit } }]);
  for (const file of ["open-parcels-package.json", "open-parcels-package.json.sig"]) {
    remote.files.set(RAW(commit, file), readFileSync(path.join(RELEASE_DIR, file)));
  }
  for (const item of releaseManifest().items) {
    for (const file of Object.keys(item.files)) {
      const name = `${item.folder}/${file}`;
      remote.files.set(RAW(commit, name), readFileSync(path.join(RELEASE_DIR, name)));
    }
  }
}
