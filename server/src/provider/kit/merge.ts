/** One parcel as several back ends of one carrier saw it, merged (OP-113). */
import type { ParcelSnapshot, SnapshotEvent } from "../snapshot.js";
import { epoch } from "./time.js";

/** One back end's answer for a code. */
export interface BackendAnswer {
  readonly backend: string;
  readonly parcel: ParcelSnapshot;
}

/** Fields a merged snapshot may take from another answer when the deciding one lacks them. */
export type MergeFill = "sender" | "receiver" | "weightKg" | "expectedFrom" | "expectedTo";

function freshness(parcel: ParcelSnapshot): number {
  return Math.max(epoch(parcel.deliveredAt), ...parcel.history.map((event) => epoch(event.at)));
}

/**
 * Combines several back ends' view of one code. The answer with the newest scan (or delivery)
 * decides status and dates; the earlier answer wins a tie. The `fill` fields it lacks are taken
 * from the first other answer that has them; a delivered parcel's expected window is never filled
 * and is dropped when listed. The histories are joined without duplicates (same time and text),
 * oldest first, and `raw` keeps each answer under its back end. No answers: null.
 */
export function mergeSnapshots(
  answers: readonly BackendAnswer[],
  fill: readonly MergeFill[],
): ParcelSnapshot | null {
  let primary: ParcelSnapshot | undefined;
  for (const { parcel } of answers) {
    if (primary === undefined || freshness(parcel) > freshness(primary)) {
      primary = parcel;
    }
  }
  if (primary === undefined) {
    return null;
  }
  const base = primary;
  const parcels = answers.map((answer) => answer.parcel);
  const seen = new Set<string>();
  const history: SnapshotEvent[] = [];
  for (const event of parcels.flatMap((parcel) => parcel.history)) {
    const key = `${event.at}\u0000${event.rawStatus}`;
    if (!seen.has(key)) {
      seen.add(key);
      history.push(event);
    }
  }
  history.sort((a, b) => epoch(a.at) - epoch(b.at));
  const filled: Partial<Record<MergeFill, string | number | null>> = {};
  for (const key of fill) {
    const window = key === "expectedFrom" || key === "expectedTo";
    filled[key] =
      window && base.delivered
        ? null
        : (base[key] ?? parcels.find((parcel) => parcel[key] !== null)?.[key] ?? null);
  }
  return {
    ...base,
    ...(filled as Partial<Pick<ParcelSnapshot, MergeFill>>),
    history,
    raw: Object.fromEntries(answers.map((answer) => [answer.backend, answer.parcel.raw])),
  };
}
