import { MAX_TRACKING_NUMBER_LENGTH, type ProviderManifest } from "../provider/manifest.js";
import type { RegisteredProvider } from "./registry.js";

/** What matching needs of an installed provider. */
export type Candidate = Pick<
  RegisteredProvider,
  "manifest" | "canTrack" | "canCheckNumber" | "checkTrackingNumber"
>;

/** How one provider takes a tracking number (decision record 0008). */
export interface Acceptance {
  readonly providerId: string;
  /** Its `accepts` takes any number: a lookup service, not the number's carrier. */
  readonly any: boolean;
  /**
   * Its own check (`checkTrackingNumber`): true (one of ours), false (only looks like one), null
   * (no check, or it cannot say). A number that fails is still asked, but never leads.
   */
  readonly checked: boolean | null;
}

const ANY_NUMBER = new Set([".*", ".+", "^.*$", "^.+$"]);
const compiledByManifest = new WeakMap<ProviderManifest, RegExp | null>();

function compiled(manifest: ProviderManifest): RegExp | null {
  if (compiledByManifest.has(manifest)) return compiledByManifest.get(manifest) ?? null;
  const accepts = manifest.tracking?.accepts;
  // Always the whole number: a pattern written without anchors must not match a part.
  const pattern = accepts === undefined ? null : new RegExp(`^(?:${accepts})$`, "u");
  compiledByManifest.set(manifest, pattern);
  return pattern;
}

/**
 * A tracking number as the patterns see it: upper case, without spaces, dashes, dots or slashes
 * (people and emails write `1Z-999.AA/1`; patterns are written without separators).
 */
export function normalizedNumber(raw: string): string {
  return raw.replace(/[\s./-]+/gu, "").toUpperCase();
}

/**
 * Whether the provider's `tracking.accepts` takes the number (false when it declares none yet):
 * the cheap filter before any call. Patterns only ever see numbers of at most
 * {@link MAX_TRACKING_NUMBER_LENGTH} characters.
 */
export function accepts(manifest: ProviderManifest, raw: string): boolean {
  const pattern = compiled(manifest);
  const number = normalizedNumber(raw);
  if (pattern === null || number.length === 0 || number.length > MAX_TRACKING_NUMBER_LENGTH) {
    return false;
  }
  return pattern.test(number);
}

const CHECKS_KEPT = 2000;
const checks = new Map<string, boolean | null>();

/** The provider's own check, for numbers its pattern took; kept per provider and number. */
async function ownCheck(provider: Candidate, number: string): Promise<boolean | null> {
  if (!provider.canCheckNumber) return null;
  const key = `${provider.manifest.id}\u0000${number}`;
  if (checks.has(key)) return checks.get(key) ?? null;
  let answer: boolean | null;
  try {
    answer = await provider.checkTrackingNumber(number);
  } catch {
    // A broken check says nothing; the pattern already matched.
    answer = null;
  }
  if (checks.size >= CHECKS_KEPT) checks.clear();
  checks.set(key, answer);
  return answer;
}

/** Whether the provider is a lookup service: it tracks, and its `tracking.accepts` takes any number. */
function takesAnyNumber(provider: Candidate): boolean {
  return provider.canTrack && ANY_NUMBER.has(provider.manifest.tracking?.accepts ?? "");
}

/**
 * The installed lookup services in the owner's `order`, then the others by id: what Settings
 * shows to reorder.
 */
export function orderedLookupServices<T extends Candidate>(
  providers: readonly T[],
  order: LookupOrder,
): T[] {
  const position = (provider: T): number => {
    const index = order.indexOf(provider.manifest.id);
    return index === -1 ? order.length : index;
  };
  return providers
    .filter(takesAnyNumber)
    .sort((a, b) => position(a) - position(b) || a.manifest.id.localeCompare(b.manifest.id));
}

/** The rank of a service that takes any number (`".*"`): asked, but never before a carrier. */
export const ANY_NUMBER_RANK = 3;

/** The owner's order of any-number services (provider ids, first counts most); see `lookup_order`. */
export type LookupOrder = readonly string[];
export const NO_ORDER: LookupOrder = [];

/**
 * Best first: a passed check (0), a specific format (1), a failed check (2), then any-number
 * services: those the owner's `order` names in that order (just under 3), the others at 3. The lower, the more a source's answer counts when answers are merged.
 */
export function acceptanceRank(item: Acceptance, order: LookupOrder = NO_ORDER): number {
  if (item.any) {
    // Named ones just before the others, in order; never as early as a failed check (2).
    const position = order.indexOf(item.providerId);
    return position === -1 ? ANY_NUMBER_RANK : ANY_NUMBER_RANK - (order.length - position) / 100;
  }
  if (item.checked === true) return 0;
  return item.checked === false ? 2 : 1;
}

/** Every tracking provider in use that accepts the number, best first (decision record 0008). */
export async function acceptingProviders(
  registry: { listOn(): readonly Candidate[] },
  raw: string,
  order: LookupOrder = NO_ORDER,
): Promise<Acceptance[]> {
  const number = normalizedNumber(raw);
  const found = await Promise.all(
    registry
      .listOn()
      .filter((provider) => provider.canTrack && accepts(provider.manifest, number))
      .map(async (provider) => ({
        providerId: provider.manifest.id,
        any: ANY_NUMBER.has(provider.manifest.tracking?.accepts ?? ""),
        checked: await ownCheck(provider, number),
      })),
  );
  return found.sort(
    (a, b) =>
      acceptanceRank(a, order) - acceptanceRank(b, order) ||
      a.providerId.localeCompare(b.providerId),
  );
}

/**
 * The provider that owns a number it cannot look up by number: one without tracking connections
 * (a shop following its own delivery network through the owner's account, as `amazon` does Amazon
 * Logistics' `DE` + 10 digits) whose specific `tracking.accepts` takes the number. Such a parcel
 * is filed under it, and other carriers' formats that merely look alike are not asked; any-number
 * lookup services still are. Undefined: no such owner.
 */
export function numberOwner(
  registry: { list(): readonly Candidate[] },
  raw: string,
): string | undefined {
  return registry
    .list()
    .filter(
      (provider) =>
        !provider.canTrack &&
        !ANY_NUMBER.has(provider.manifest.tracking?.accepts ?? "") &&
        accepts(provider.manifest, raw),
    )
    .map((provider) => provider.manifest.id)
    .sort()[0];
}
