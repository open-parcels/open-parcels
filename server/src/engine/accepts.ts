import {
  compileTrackingFormats,
  matchTrackingFormats,
  type CompiledFormats,
} from "open-parcels-rules";
import { MAX_TRACKING_NUMBER_LENGTH, type ProviderManifest } from "../provider/manifest.js";
import type { RegisteredProvider } from "./registry.js";

/** What matching needs of an installed provider. */
export type Candidate = Pick<RegisteredProvider, "manifest" | "canTrack" | "checkTrackingNumber">;

/** How one provider takes a tracking number (decision record 0008). */
export interface Acceptance {
  readonly providerId: string;
  /** Its `accepts` takes any number: a lookup service, not the number's carrier. */
  readonly any: boolean;
  /**
   * Its check digit for the number's format: true (passes), false (fails), null (none applies).
   * A failed check is still asked, but never leads.
   */
  readonly checked: boolean | null;
}

interface Compiled {
  readonly accepts: RegExp;
  readonly any: boolean;
  readonly checks: CompiledFormats | null;
}

const ANY_NUMBER = new Set([".*", ".+", "^.*$", "^.+$"]);
const compiledByManifest = new WeakMap<ProviderManifest, Compiled | null>();

function compile(manifest: ProviderManifest): Compiled | null {
  if (compiledByManifest.has(manifest)) return compiledByManifest.get(manifest) ?? null;
  const tracking = manifest.tracking;
  const compiled =
    tracking === undefined
      ? null
      : {
          // Always the whole number: a pattern written without anchors must not match a part.
          accepts: new RegExp(`^(?:${tracking.accepts})$`, "u"),
          any: ANY_NUMBER.has(tracking.accepts),
          checks:
            tracking.check_digits === undefined
              ? null
              : compileTrackingFormats(
                  manifest.id,
                  tracking.check_digits.map((check) => ({
                    name: check.name,
                    regex: check.pattern,
                    // Validated against the rules' schema when the manifest was read.
                    validation: { checksum: check.checksum as never },
                    test_numbers: { valid: [], invalid: [] },
                  })),
                ),
        };
  compiledByManifest.set(manifest, compiled);
  return compiled;
}

/** A tracking number as the patterns see it: upper case, without spaces. */
export function normalizedNumber(raw: string): string {
  return raw.replace(/\s+/gu, "").toUpperCase();
}

/**
 * How the provider takes the number, or null when its manifest does not accept it (or declares
 * nothing yet). Patterns only ever see numbers of at most {@link MAX_TRACKING_NUMBER_LENGTH}
 * characters.
 */
export function acceptance(manifest: ProviderManifest, raw: string): Acceptance | null {
  const compiled = compile(manifest);
  const number = normalizedNumber(raw);
  if (compiled === null || number.length === 0 || number.length > MAX_TRACKING_NUMBER_LENGTH) {
    return null;
  }
  if (!compiled.accepts.test(number)) return null;
  let checked: boolean | null = null;
  if (compiled.checks !== null) {
    const matches = matchTrackingFormats(compiled.checks, number);
    if (matches.length > 0) checked = matches.some((match) => match.checksumValid !== false);
  }
  return { providerId: manifest.id, any: compiled.any, checked };
}

/** Best first: a passed check digit, a specific format, a failed check, then any-number services. */
function rank(item: Acceptance): number {
  if (item.any) return 3;
  if (item.checked === true) return 0;
  return item.checked === false ? 2 : 1;
}

/** Both checks together: any failure fails, else any pass passes. */
export function combinedCheck(a: boolean | null, b: boolean | null): boolean | null {
  if (a === false || b === false) return false;
  return a === true || b === true ? true : null;
}

const CODE_CHECKS_KEPT = 2000;
const codeChecks = new Map<string, boolean | null>();

/** The provider's own check (`checkTrackingNumber`), kept per provider and number. */
async function codeCheck(provider: Candidate, number: string): Promise<boolean | null> {
  if (provider.manifest.tracking?.checks_in_code !== true) return null;
  const key = `${provider.manifest.id}\u0000${number}`;
  if (codeChecks.has(key)) return codeChecks.get(key) ?? null;
  let answer: boolean | null;
  try {
    answer = await provider.checkTrackingNumber(number);
  } catch {
    // A broken check says nothing; the pattern already matched.
    answer = null;
  }
  if (codeChecks.size >= CODE_CHECKS_KEPT) codeChecks.clear();
  codeChecks.set(key, answer);
  return answer;
}

/** Every installed tracking provider that accepts the number, best first (decision record 0008). */
export async function acceptingProviders(
  registry: { list(): readonly Candidate[] },
  raw: string,
): Promise<Acceptance[]> {
  const number = normalizedNumber(raw);
  const found = await Promise.all(
    registry
      .list()
      .filter((provider) => provider.canTrack)
      .map(async (provider) => {
        const accepted = acceptance(provider.manifest, number);
        if (accepted === null) return null;
        const checked = combinedCheck(accepted.checked, await codeCheck(provider, number));
        return { ...accepted, checked };
      }),
  );
  return found
    .filter((item): item is Acceptance => item !== null)
    .sort((a, b) => rank(a) - rank(b) || a.providerId.localeCompare(b.providerId));
}
