import type { FetchResult, ParcelSnapshot } from "../provider/api.js";
import { emptyAnswer } from "../provider/kit/track.js";
import { compareTimes } from "./utc.js";
import type { ProviderManifest } from "../provider/manifest.js";

/** A carrier's status text past this is not a placeholder; the cap also bounds the patterns' work. */
const MAX_PLACEHOLDER_TEXT = 500;

const compiledByManifest = new WeakMap<ProviderManifest, readonly RegExp[]>();

function patternsOf(manifest: ProviderManifest): readonly RegExp[] {
  const known = compiledByManifest.get(manifest);
  if (known !== undefined) return known;
  const patterns = (manifest.tracking?.placeholders ?? []).map(
    (pattern) => new RegExp(pattern, "iu"),
  );
  compiledByManifest.set(manifest, patterns);
  return patterns;
}

function withoutPlaceholderScans(
  found: ParcelSnapshot,
  isPlaceholder: (text: string | null) => boolean,
): ParcelSnapshot {
  if (found.empty === true) return found;
  const history = found.history.filter((event) => !isPlaceholder(event.rawStatus));
  if (history.length === found.history.length && !isPlaceholder(found.rawStatus)) return found;
  if (history.length === 0) return emptyAnswer(found.carrier, found.trackingNumber);
  // The host sorts the history later (reconciler); the newest scan is picked by time, not place.
  const newest = history.reduce<(typeof history)[number] | undefined>(
    (latest, event) =>
      latest === undefined || compareTimes(event.at, latest.at) > 0 ? event : latest,
    undefined,
  );
  return {
    ...found,
    history,
    ...(isPlaceholder(found.rawStatus) ? { rawStatus: newest?.rawStatus ?? null } : {}),
  };
}

/**
 * A tracking answer without the scans the provider's manifest names as placeholders
 * (`tracking.placeholders`): an answer left with no scan is empty (decision record 0008, 3), so
 * it never counts as found nor overrides real data.
 */
export function withoutPlaceholders(manifest: ProviderManifest, result: FetchResult): FetchResult {
  const patterns = patternsOf(manifest);
  if (patterns.length === 0) return result;
  const isPlaceholder = (text: string | null): boolean =>
    text !== null &&
    text.length <= MAX_PLACEHOLDER_TEXT &&
    patterns.some((pattern) => pattern.test(text));
  return {
    ...result,
    snapshots: result.snapshots.map((found) => withoutPlaceholderScans(found, isPlaceholder)),
  };
}
