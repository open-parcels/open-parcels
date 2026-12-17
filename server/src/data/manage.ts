import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.js";

/** Folders under the data directory that only hold re-fetchable copies. */
export const CACHE_NAMES = ["images", "tiles", "collages"] as const;
export type CacheName = (typeof CACHE_NAMES)[number];

/** Counts and sizes for the Data page. */
export interface DataSummary {
  readonly parcels: number;
  readonly archived_parcels: number;
  readonly orders: number;
  readonly scans: number;
  readonly raw_payloads: number;
  readonly events: number;
  readonly database_bytes: number;
  readonly cache_bytes: Readonly<Record<CacheName, number>>;
}

async function count(db: Kysely<Database>, table: keyof Database): Promise<number> {
  const row = await db
    .selectFrom(table)
    .select((eb) => eb.fn.countAll<number>().as("n"))
    .executeTakeFirst();
  return row?.n ?? 0;
}

async function fileBytes(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

/** Files looked at together: all ~14 000 map tiles at once kept every other request waiting. */
const STAT_BATCH = 64;
/** How long a cache folder's size is reused: adding it up takes seconds on a slow disk. */
const SIZE_REUSE_MS = 10 * 60 * 1000;
const sizes = new Map<string, { readonly bytes: number; readonly at: number }>();

async function fileSize(file: string): Promise<number> {
  try {
    const info = await stat(file);
    return info.isFile() ? info.size : 0;
  } catch {
    return 0;
  }
}

/** Total size of the files below `dir`, a batch at a time; 0 when it does not exist. */
async function directoryBytes(dir: string): Promise<number> {
  let entries: string[];
  try {
    entries = await readdir(dir, { recursive: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (let start = 0; start < entries.length; start += STAT_BATCH) {
    const batch = entries.slice(start, start + STAT_BATCH);
    const batchSizes = await Promise.all(batch.map((entry) => fileSize(path.join(dir, entry))));
    total += batchSizes.reduce((sum, size) => sum + size, 0);
  }
  return total;
}

/** `directoryBytes`, reused for {@link SIZE_REUSE_MS}; `clearCache` forgets it. */
async function cachedDirectoryBytes(dir: string, now = Date.now()): Promise<number> {
  const known = sizes.get(dir);
  if (known !== undefined && now - known.at < SIZE_REUSE_MS) return known.bytes;
  const bytes = await directoryBytes(dir);
  sizes.set(dir, { bytes, at: now });
  return bytes;
}

export async function dataSummary(
  db: Kysely<Database>,
  dataDir: string,
  databasePath: string,
): Promise<DataSummary> {
  const archived = await db
    .selectFrom("parcels")
    .select((eb) => eb.fn.countAll<number>().as("n"))
    .where("archived_at", "is not", null)
    .executeTakeFirst();
  const orders = await db
    .selectFrom("orders")
    .select((eb) => eb.fn.countAll<number>().as("n"))
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  const caches = await Promise.all(
    CACHE_NAMES.map(
      async (name) => [name, await cachedDirectoryBytes(path.join(dataDir, name))] as const,
    ),
  );
  return {
    parcels: await count(db, "parcels"),
    archived_parcels: archived?.n ?? 0,
    orders: orders?.n ?? 0,
    scans: await count(db, "parcel_events"),
    raw_payloads: await count(db, "parcel_raw"),
    events: await count(db, "outbox"),
    database_bytes: (await fileBytes(databasePath)) + (await fileBytes(`${databasePath}-wal`)),
    cache_bytes: Object.fromEntries(caches) as Record<CacheName, number>,
  };
}

/** Empties a cache folder; its contents are fetched again when needed. Returns bytes freed. */
export async function clearCache(dataDir: string, name: CacheName): Promise<number> {
  const dir = path.join(dataDir, name);
  const bytes = await directoryBytes(dir);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  sizes.delete(dir);
  return bytes;
}
