import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

// libvips keeps up to 50 MB of finished operations and one worker thread per core by default,
// each with its own malloc arena: under many page loads that filled the container's memory limit.
// Collages are small and cached on disk, so neither the cache nor the threads are needed.
sharp.cache(false);
sharp.concurrency(1);

/** Width and height of a parcel or order picture, in pixels. */
const COLLAGE_SIZE = 256;
const MAX_TILES = 9;
/** Collages not rebuilt for this long are deleted by `prune()`; a parcel still shown builds anew. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Largest picture decoded, in pixels (a 24-megapixel photo fits; a decompression bomb not). */
const MAX_INPUT_PIXELS = 24_000_000;

/** Bump when the layout changes, so collages drawn the old way are not served again. */
const LAYOUT_VERSION = "rows-1";
/** Space between tiles, in pixels; the canvas colour shows through it. */
const GAP = 4;
const CANVAS = { r: 226, g: 232, b: 240, alpha: 1 };
const TILE = { r: 255, g: 255, b: 255, alpha: 1 };

/**
 * How many tiles go in each row, top to bottom, so no cell stays empty: 1 alone, 2 side by side,
 * 3 as two on top and one across the bottom, 4 as 2×2, then rows of three with what is left
 * across the bottom (5: 3+2, 7: 3+3+1, 8: 3+3+2, 9: 3×3). More than nine show eight and "+N".
 */
export function rowsFor(count: number): number[] {
  const tiles = Math.max(1, Math.min(count, MAX_TILES));
  if (tiles <= 2) return [tiles];
  if (tiles <= 4) return [2, tiles - 2];
  const rows: number[] = [];
  for (let left = tiles; left > 0; left -= 3) rows.push(Math.min(3, left));
  return rows;
}

interface Cell {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Where each tile goes on the square canvas, row by row. */
function cells(count: number): Cell[] {
  const rows = rowsFor(count);
  const height = (COLLAGE_SIZE - GAP * (rows.length - 1)) / rows.length;
  return rows.flatMap((columns, row) => {
    const width = (COLLAGE_SIZE - GAP * (columns - 1)) / columns;
    return Array.from({ length: columns }, (_, column) => {
      const left = Math.round(column * (width + GAP));
      const top = Math.round(row * (height + GAP));
      return {
        left,
        top,
        width: Math.round((column + 1) * (width + GAP) - GAP) - left,
        height: Math.round((row + 1) * (height + GAP) - GAP) - top,
      };
    });
  });
}

/** The "+N" tile when more pictures exist than fit. */
function moreTile(cell: Cell, more: number): Buffer {
  const font = Math.round(Math.min(cell.width, cell.height) * 0.36);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(cell.width)}" height="${String(cell.height)}">` +
      `<rect width="100%" height="100%" fill="#1e293b"/>` +
      `<text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" ` +
      `font-family="sans-serif" font-weight="700" font-size="${String(font)}" fill="#f8fafc">` +
      `+${String(more)}</text></svg>`,
  );
}

/** One picture fitted whole into its cell on white, never cropped. */
function fitted(bytes: Buffer, cell: Cell): Promise<Buffer | null> {
  return sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
    .flatten({ background: TILE })
    .resize(cell.width, cell.height, { fit: "contain", background: TILE })
    .png()
    .toBuffer()
    .catch(() => null);
}

/** A built collage, and whether every picture made it in. */
export interface Collage {
  readonly png: Buffer;
  readonly complete: boolean;
}

/**
 * One PNG from item pictures, laid out in rows (see `rowsFor`). Built pictures are kept on disk by
 * their addresses, so the same items never cost the work twice. `load` returns a picture's bytes,
 * or null when it cannot be had (it is then left out).
 */
export class CollageMaker {
  /** Collages being built, so the same items asked for twice at once are built once (AU-1-102). */
  readonly #building = new Map<string, Promise<Collage | null>>();

  constructor(
    private readonly cacheDir: string,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The collage, and whether every picture made it in (a partial one is not kept, and clients
   * should fetch it again soon, AU-6-10).
   */
  async make(
    pictures: readonly string[],
    load: (picture: string) => Promise<Buffer | null>,
  ): Promise<Collage | null> {
    if (pictures.length === 0) return null;
    const key = createHash("sha256")
      .update([LAYOUT_VERSION, ...pictures].join("\n"))
      .digest("hex")
      .slice(0, 32);
    const running = this.#building.get(key);
    if (running !== undefined) return running;
    const build = this.#build(key, pictures, load).finally(() => this.#building.delete(key));
    this.#building.set(key, build);
    return build;
  }

  async #build(
    key: string,
    pictures: readonly string[],
    load: (picture: string) => Promise<Buffer | null>,
  ): Promise<Collage | null> {
    const file = path.join(this.cacheDir, `${key}.png`);
    const cached = await readFile(file).catch(() => null);
    if (cached !== null) return { png: cached, complete: true };

    const overflow = pictures.length > MAX_TILES;
    // With more pictures than tiles, the last tile counts the rest.
    const wanted = pictures.slice(0, overflow ? MAX_TILES - 1 : MAX_TILES);
    const loaded = (await Promise.all(wanted.map(load))).filter(
      (bytes): bytes is Buffer => bytes !== null,
    );
    if (loaded.length === 0) return null;
    const layout = cells(overflow ? MAX_TILES : loaded.length);
    // One decode at a time: nine large photos at once could hold their pixels together.
    const tiles: (Buffer | null)[] = [];
    for (const [index, bytes] of loaded.entries()) {
      const cell = layout[index];
      tiles.push(cell === undefined ? null : await fitted(bytes, cell));
    }
    const layers: { input: Buffer; left: number; top: number }[] = [];
    tiles.forEach((input, index) => {
      const cell = layout[index];
      if (input !== null && cell !== undefined)
        layers.push({ input, left: cell.left, top: cell.top });
    });
    const last = layout[MAX_TILES - 1];
    if (overflow && last !== undefined) {
      layers.push({
        input: await sharp(moreTile(last, pictures.length - wanted.length))
          .png()
          .toBuffer(),
        left: last.left,
        top: last.top,
      });
    }
    if (layers.length === 0) return null;
    const png = await sharp({
      create: { width: COLLAGE_SIZE, height: COLLAGE_SIZE, channels: 4, background: CANVAS },
    })
      .composite(layers)
      .png()
      .toBuffer();
    // A picture that failed to load may load next time: only a complete collage is kept.
    const complete = loaded.length === wanted.length && tiles.every((bytes) => bytes !== null);
    if (complete) {
      await mkdir(this.cacheDir, { recursive: true });
      // Written aside and renamed, so a crash midway never leaves a truncated picture cached.
      const temporary = `${file}.${String(process.pid)}.tmp`;
      await writeFile(temporary, png);
      await rename(temporary, file);
    }
    return { png, complete };
  }

  /** Deletes collages older than 30 days. Returns how many were removed. */
  async prune(): Promise<number> {
    let names: string[];
    try {
      names = await readdir(this.cacheDir);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const name of names.filter((entry) => entry.endsWith(".png") || entry.endsWith(".tmp"))) {
      const file = path.join(this.cacheDir, name);
      if (this.now() - (await stat(file)).mtimeMs > MAX_AGE_MS) {
        await rm(file, { force: true });
        removed += 1;
      }
    }
    return removed;
  }
}
