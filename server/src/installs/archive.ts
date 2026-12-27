import { gunzipSync } from "node:zlib";

/**
 * An uploaded `.opp` file: a gzipped tar of one item's folder (its manifest and the files next to
 * it). Only plain files are read; anything else in it is refused.
 */

const BLOCK = 512;
const MAX_UNPACKED = 8 * 1024 * 1024;
const MAX_FILES = 20;

function text(header: Buffer, from: number, length: number): string {
  const field = header.subarray(from, from + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? length : end).toString("utf8");
}

/** The files of the archive by base name; throws on anything unusual. */
export function readArchive(packed: Buffer): ReadonlyMap<string, Buffer> {
  const tar = gunzipSync(packed, { maxOutputLength: MAX_UNPACKED });
  const files = new Map<string, Buffer>();
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0;) {
    const header = tar.subarray(at, at + BLOCK);
    const size = Number.parseInt(text(header, 124, 12).trim(), 8);
    const type = text(header, 156, 1);
    // A size past the end would silently give a cut-off file (AU-1-94).
    if (!Number.isInteger(size) || size < 0 || at + BLOCK + size > tar.length) {
      throw new Error("the archive is damaged");
    }
    const name = text(header, 0, 100).split("/").at(-1) ?? "";
    if (type === "" || type === "0") {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(name)) throw new Error(`bad file name ${name}`);
      if (files.has(name)) throw new Error(`two files are called ${name}`);
      files.set(name, tar.subarray(at + BLOCK, at + BLOCK + size));
      if (files.size > MAX_FILES) throw new Error("too many files");
    } else if (type !== "5" && type !== "g" && type !== "x") {
      throw new Error("the archive holds something other than files");
    }
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return files;
}
