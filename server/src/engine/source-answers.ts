import type { Kysely, Transaction } from "kysely";
import { isoNow, type Clock } from "../clock.js";
import type { Database, SourceAnswer } from "../db/schema.js";
import type { UpdateLog } from "../events/changes.js";
import { UNRANKED } from "./sources.js";
import { findParcel } from "./twins.js";

/** A source that missed a parcel once is asked about it again after this; it doubles per miss. */
const MISS_BACKOFF_MS = 30 * 60 * 1000;
/** Never longer than a day: numbers often become known later (decision record 0008). */
const MAX_MISS_BACKOFF_MS = 24 * 60 * 60 * 1000;

/** How long a source waits before it is asked again after `misses` answers in a row without the parcel. */
export function missBackoffMs(misses: number): number {
  return Math.min(MAX_MISS_BACKOFF_MS, MISS_BACKOFF_MS * 2 ** Math.max(0, misses - 1));
}

/** What choosing a parcel's lead needs of one of its links. */
export interface LeadCandidate {
  readonly connection_id: string;
  readonly provider: string;
  readonly kind: string;
  readonly ignored: number;
  readonly answer: SourceAnswer | null;
  readonly rank: number | null;
}

/**
 * The source that leads a parcel's merge (decision record 0008): of its tracking sources the owner
 * did not untick and that found it, the best ranked (a passed check digit, a specific format, a
 * failed check, any-number services), then by provider id. `answering` counts as found: the source
 * whose answer is being applied. Undefined while none found it.
 */
export function pickLead<T extends LeadCandidate>(
  links: readonly T[],
  answering?: string,
): T | undefined {
  return links
    .filter(
      (link) =>
        link.kind === "tracking" &&
        link.ignored === 0 &&
        (link.answer === "found" || link.connection_id === answering),
    )
    .sort(
      (a, b) =>
        (a.rank ?? UNRANKED) - (b.rank ?? UNRANKED) ||
        a.provider.localeCompare(b.provider) ||
        a.connection_id.localeCompare(b.connection_id),
    )[0];
}

/** The links of these parcels as choosing a lead needs them. */
export async function leadCandidates(
  db: Kysely<Database>,
  parcelIds: readonly string[],
): Promise<(LeadCandidate & { readonly parcel_id: string })[]> {
  if (parcelIds.length === 0) return [];
  return db
    .selectFrom("parcel_connections")
    .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
    .select([
      "parcel_connections.parcel_id",
      "parcel_connections.connection_id",
      "parcel_connections.ignored",
      "parcel_connections.answer",
      "parcel_connections.rank",
      "connections.provider",
      "connections.kind",
    ])
    .where("parcel_connections.parcel_id", "in", parcelIds)
    .execute();
}

/** One tracking run's answers per asked parcel id. */
export interface RunAnswers {
  readonly found: readonly string[];
  readonly empty: readonly string[];
  readonly notFound: readonly string[];
}

/**
 * Stores what one tracking source answered about each parcel it was asked about: found resets its
 * misses; empty and not found count a miss and hold the source back ({@link missBackoffMs}) without
 * ever unlinking it.
 */
export async function recordAnswers(
  db: Kysely<Database>,
  clock: Clock,
  connectionId: string,
  answers: RunAnswers,
): Promise<void> {
  const now = isoNow(clock);
  if (answers.found.length > 0) {
    await db
      .updateTable("parcel_connections")
      .set({ answer: "found", answered_at: now, misses: 0, next_ask_at: null })
      .where("connection_id", "=", connectionId)
      .where("parcel_id", "in", answers.found)
      .execute();
  }
  const missed = [...answers.empty, ...answers.notFound];
  if (missed.length === 0) return;
  const empty = new Set(answers.empty);
  const rows = await db
    .selectFrom("parcel_connections")
    .select(["parcel_id", "misses"])
    .where("connection_id", "=", connectionId)
    .where("parcel_id", "in", missed)
    .execute();
  for (const row of rows) {
    const misses = row.misses + 1;
    await db
      .updateTable("parcel_connections")
      .set({
        answer: empty.has(row.parcel_id) ? "empty" : "not_found",
        answered_at: now,
        misses,
        next_ask_at: new Date(clock.now().getTime() + missBackoffMs(misses)).toISOString(),
      })
      .where("connection_id", "=", connectionId)
      .where("parcel_id", "=", row.parcel_id)
      .execute();
  }
}

/**
 * The parcel's lookup state from all its sources: found while any ticked source found it, else
 * not found once one answered. Parcels none of whose ticked sources answered keep theirs.
 */
export function lookupStates(
  links: readonly (LeadCandidate & { readonly parcel_id: string })[],
  parcelIds: readonly string[],
): { found: string[]; notFound: string[] } {
  const found: string[] = [];
  const notFound: string[] = [];
  for (const id of parcelIds) {
    const answers = links
      .filter((link) => link.parcel_id === id && link.kind === "tracking" && link.ignored === 0)
      .map((link) => link.answer);
    if (answers.includes("found")) found.push(id);
    else if (answers.some((answer) => answer !== null)) notFound.push(id);
  }
  return { found, notFound };
}

/** Stores the lookup states `lookupStates` gave; `since` moves only when a parcel's state changes. */
export async function storeLookupStates(
  db: Kysely<Database>,
  clock: Clock,
  states: { readonly found: readonly string[]; readonly notFound: readonly string[] },
): Promise<void> {
  const now = isoNow(clock);
  for (const [ids, state] of [
    [states.found, "found"],
    [states.notFound, "not_found"],
  ] as const) {
    if (ids.length === 0) {
      continue;
    }
    await db
      .updateTable("parcels")
      .set((eb) => ({
        lookup_since: eb
          .case()
          .when("lookup_state", "=", state)
          .then(eb.ref("lookup_since"))
          .else(now)
          .end(),
        lookup_state: state,
        lookup_checked_at: now,
      }))
      .where("id", "in", ids)
      .execute();
  }
}

/**
 * Files each parcel under the provider of the source that leads it (`parcels.carrier` reflects the
 * lead), unless another parcel of that carrier has the same number: the two stay apart, as before.
 */
export async function followLeads(
  db: Transaction<Database>,
  env: { readonly clock: Clock; readonly updates?: UpdateLog },
  parcelIds: readonly string[],
  links: Awaited<ReturnType<typeof leadCandidates>>,
): Promise<void> {
  if (parcelIds.length === 0) return;
  const parcels = await db
    .selectFrom("parcels")
    .select(["id", "carrier", "tracking_number"])
    .where("id", "in", parcelIds)
    .execute();
  for (const parcel of parcels) {
    const lead = pickLead(links.filter((link) => link.parcel_id === parcel.id));
    if (lead === undefined || lead.provider === parcel.carrier) continue;
    if ((await findParcel(db, lead.provider, parcel.tracking_number)) !== undefined) continue;
    await env.updates?.parcel(parcel.id);
    await db
      .updateTable("parcels")
      .set({ carrier: lead.provider, updated_at: isoNow(env.clock) })
      .where("id", "=", parcel.id)
      .execute();
  }
}
