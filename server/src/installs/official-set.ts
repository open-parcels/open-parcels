import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { OFFICIAL_REPOSITORY, type PackageItem } from "./package.js";

/**
 * The official set (decision record 0007): the image carries no providers or themes. A server
 * installs the items of the official repository's newest release from the repository itself, as
 * verified installs, and from then on they update like any verified install.
 * `<data>/installs/official-set.json` records every id offered so far, so an item the user
 * uninstalled never comes back, and an id that is new in a later release is installed once.
 * Servers that had the starter copy (decision record 0006) keep their `starter.json`, renamed.
 */

export const OFFICIAL_SET_RECORD = "official-set.json";
/** The record's name before 0007, when the image's starter copy filled it. */
const LEGACY_RECORD = "starter.json";

const recordSchema = z.strictObject({
  schema: z.literal(1),
  seeded: z.array(z.string().regex(/^[a-z]+\/[a-z0-9_]{2,40}$/)),
});

/** The ids already offered (`kind/id`); empty on a server that never reached the repository. */
export function readSeeded(installsDir: string): Set<string> {
  const file = path.join(installsDir, OFFICIAL_SET_RECORD);
  const legacy = path.join(installsDir, LEGACY_RECORD);
  if (!existsSync(file) && existsSync(legacy)) renameSync(legacy, file);
  if (!existsSync(file)) return new Set();
  return new Set(recordSchema.parse(JSON.parse(readFileSync(file, "utf8"))).seeded);
}

export function writeSeeded(installsDir: string, seeded: ReadonlySet<string>): void {
  const file = path.join(installsDir, OFFICIAL_SET_RECORD);
  const body = { schema: 1, seeded: [...seeded].sort() };
  writeFileSync(`${file}.tmp`, `${JSON.stringify(body, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export const seedKey = (item: Pick<PackageItem, "kind" | "id">): string =>
  `${item.kind}/${item.id}`;

/**
 * Where installing the official set stands, for the Providers and Status pages.
 * `off`: nothing is fetched (OPENPARCELS_PROVIDERS_REMOTE). `checking`: reading the newest
 * release. `installing`: installing its new items. `ready`: the set is up to date with the
 * release read last. `unreachable`: the repository could not be read; tried again at `retryAt`.
 */
export interface OfficialSetStatus {
  readonly state: "off" | "checking" | "installing" | "ready" | "unreachable";
  readonly error: string | null;
  readonly checkedAt: string | null;
  readonly retryAt: string | null;
  /** The release read last, e.g. `v1.0.28`. */
  readonly version: string | null;
  /** While installing: items done (installed or failed) of those to install. */
  readonly progress: { readonly done: number; readonly total: number } | null;
}

/** The first retry after a failed read, doubled each time up to the cap. */
export const RETRY_FIRST_MS = 60_000;
export const RETRY_MAX_MS = 60 * 60 * 1000;

/** The status as the API shows it (`/status`, `/providers/installed`). */
export interface OfficialSetView {
  readonly state: OfficialSetStatus["state"];
  readonly error: string | null;
  readonly checked_at: string | null;
  readonly retry_at: string | null;
  readonly version: string | null;
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly paused_until: string | null;
}

export function officialSetView(
  status: OfficialSetStatus,
  pausedUntil: string | null,
): OfficialSetView {
  return {
    state: status.state,
    error: status.error,
    checked_at: status.checkedAt,
    retry_at: status.retryAt,
    version: status.version,
    progress: status.progress,
    paused_until: pausedUntil,
  };
}

/** Items of the official set installed at once. */
export const SET_CONCURRENCY = 5;

/** Runs `work` over `items`, at most `limit` at a time. */
export async function eachLimited<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/** Whether an install is a provider of the official repository. */
export function isOfficialProvider(record: {
  readonly kind: string;
  readonly repository: string | null;
}): boolean {
  return record.kind === "provider" && record.repository === OFFICIAL_REPOSITORY;
}
