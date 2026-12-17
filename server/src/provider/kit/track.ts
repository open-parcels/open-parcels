import type { FetchResult, ProviderContext } from "../api.js";
import {
  CaptchaError,
  ConnectionResetError,
  InvalidConfigError,
  RateLimitedError,
  RequestTimeoutError,
  SignInRejectedError,
  TransientError,
} from "../errors.js";
import {
  HostNotAllowedError,
  type HttpResponse,
  type ProviderHttp,
  type RequestOptions,
} from "../http.js";
import { snapshot, type ParcelSnapshot } from "../snapshot.js";
import { readJson } from "./json.js";

export type { ParcelStatus } from "../../domain/parcel.js";

export interface ReporterOptions {
  /** Report each key once per reporter (default) or every time it is seen. */
  readonly once?: boolean;
}

/** A function that reports unmapped keys under one kind. */
export function unknownReporter(
  context: Pick<ProviderContext<unknown, unknown>, "reportUnknown">,
  kind: string,
  options: ReporterOptions = {},
): (key: string) => void {
  const seen = new Set<string>();
  return (key) => {
    if (options.once === false || !seen.has(key)) {
      seen.add(key);
      context.reportUnknown(kind, key);
    }
  };
}

export interface TrackOptions {
  /** Codes that do not match are never sent. */
  readonly plausible: RegExp;
  /** Spelling of a code as it is checked and sent. Default: trimmed upper case. */
  readonly normalize?: (code: string) => string;
  /** Look a code up only once when it is listed twice. Default true. */
  readonly dedupe?: boolean;
}

const defaultNormalize = (code: string): string => code.trim().toUpperCase();
const asGiven = (code: string): string => code;

/**
 * A lookup's answer filed under the code as tracked. Carriers often echo their own number (a
 * parcel number, a token, a reformatted code); that one is kept as the external reference, never
 * as the tracking number, so the answer can never become a second parcel. A hand-off keeps its own key.
 */
export function asTracked(found: ParcelSnapshot, tracked: string): ParcelSnapshot {
  if (found.trackingNumber === tracked) {
    return found;
  }
  // An empty echo or the same code spelled differently is no reference of its own (OP-100).
  const echo = found.trackingNumber.trim();
  const ownNumber = echo !== "" && spelling(echo) !== spelling(tracked);
  return {
    ...found,
    trackingNumber: tracked,
    externalRef: found.externalRef ?? (ownNumber ? echo : null),
  };
}

/**
 * The answer for a code the service knows but has nothing to say about yet (its "pending, may not
 * have been sent yet"): not "not found", and never data. See `ParcelSnapshot.empty`.
 */
export function emptyAnswer(carrier: string, trackingNumber: string): ParcelSnapshot {
  return { ...snapshot({ carrier, trackingNumber, status: null, rawStatus: null }), empty: true };
}

/** A code's comparable form, as the engine compares codes: upper case, no spaces, dashes, dots or slashes. */
const spelling = (code: string): string => code.toUpperCase().replace(/[\s./-]/gu, "");

/**
 * The carrier's own number for a tracked parcel, as the external reference: null when it is
 * missing or the same as the code tracked. The tracking number stays the code tracked.
 */
export function echoRef(echo: string | null, tracked: string): string | null {
  return echo === null || echo === tracked ? null : echo;
}

/**
 * Errors that concern the whole connection (sign-in, rate limit, captcha, settings, the network):
 * they stop the run at once. Anything else is the carrier's answer to one code (an odd page, a
 * 500 for that number) and must not cost the other codes their lookup (AU-3-1).
 */
function stopsTheRun(error: unknown): boolean {
  return (
    error instanceof SignInRejectedError ||
    error instanceof RateLimitedError ||
    error instanceof CaptchaError ||
    error instanceof InvalidConfigError ||
    error instanceof HostNotAllowedError ||
    error instanceof RequestTimeoutError ||
    error instanceof ConnectionResetError
  );
}

/** After this many failed codes in a row the carrier is taken to be down: the run stops. */
const MAX_FAILED_IN_A_ROW = 3;

/**
 * Asks each unit (a code or a batch) in turn. A unit whose answer fails on its own is skipped and
 * left out of `asked`, so it keeps its lookup state; the run fails only when the error concerns
 * the connection, when several units fail in a row, or when every unit failed.
 */
async function askEach<T>(
  units: readonly T[],
  ask: (unit: T) => Promise<void>,
  codesOf: (unit: T) => readonly string[],
): Promise<{ asked: string[]; skipped: boolean }> {
  const asked: string[] = [];
  let firstError: Error | undefined;
  let inARow = 0;
  for (const unit of units) {
    try {
      await ask(unit);
      asked.push(...codesOf(unit));
      inARow = 0;
    } catch (error) {
      if (stopsTheRun(error)) throw error;
      firstError ??= error instanceof Error ? error : new TransientError(String(error));
      inARow += 1;
      if (inARow >= MAX_FAILED_IN_A_ROW) throw error;
    }
  }
  if (firstError !== undefined && asked.length === 0) throw firstError;
  return { asked, skipped: firstError !== undefined };
}

/**
 * Looks codes up one at a time, so the host limiter paces them. An error about the connection
 * (sign-in, rate limit, captcha, network) stops the run before more requests go out; a code whose
 * own answer fails is skipped and keeps its lookup state. `lookUp` gets the code as sent and as tracked. A null answer means
 * "not found" and leaves the code out.
 *
 * Passing just a pattern checks and sends codes exactly as given, without de-duplication.
 */
export async function trackEach(
  trackingNumbers: readonly string[],
  options: RegExp | TrackOptions,
  lookUp: (code: string, tracked: string) => Promise<ParcelSnapshot | null>,
): Promise<FetchResult> {
  const settings: TrackOptions =
    options instanceof RegExp ? { plausible: options, normalize: asGiven, dedupe: false } : options;
  const normalize = settings.normalize ?? defaultNormalize;
  const snapshots: ParcelSnapshot[] = [];
  const done = new Set<string>();
  const units: { code: string; trackingNumber: string }[] = [];
  for (const trackingNumber of trackingNumbers) {
    const code = normalize(trackingNumber);
    if ((settings.dedupe !== false && done.has(code)) || !settings.plausible.test(code)) {
      continue;
    }
    done.add(code);
    units.push({ code, trackingNumber });
  }
  const { asked, skipped } = await askEach(
    units,
    async ({ code, trackingNumber }) => {
      const found = await lookUp(code, trackingNumber);
      if (found !== null) snapshots.push(asTracked(found, trackingNumber));
    },
    ({ trackingNumber }) => [trackingNumber],
  );
  // A lookup answers only for the codes asked; whether a missing one is gone is the not-found
  // lookup state's call (archived after 30 days), never the removal grace period's.
  return { snapshots, complete: false, ...(skipped ? { asked } : {}) };
}

/**
 * Looks codes up `size` at a time, for carriers that answer several codes in one request
 * (OP-111). The batches go out one after the other, so the host limiter paces them; errors are
 * handled as in `trackEach`, per batch. `lookUp` gets the codes as sent and returns the answers it found, keyed by
 * the code as sent; a code it leaves out (or maps to null) was not found. Each answer is filed
 * under the code as tracked, as with `trackEach`.
 *
 * Passing just a pattern checks and sends codes exactly as given; a code listed twice is asked
 * for once either way, since one batch cannot carry it twice.
 */
export async function trackBatches(
  trackingNumbers: readonly string[],
  options: RegExp | TrackOptions,
  size: number,
  lookUp: (codes: readonly string[]) => Promise<ReadonlyMap<string, ParcelSnapshot | null>>,
): Promise<FetchResult> {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError("trackBatches needs a batch size of at least 1.");
  }
  const settings: TrackOptions =
    options instanceof RegExp ? { plausible: options, normalize: asGiven } : options;
  const normalize = settings.normalize ?? defaultNormalize;
  /** Code as sent → code as tracked (the first spelling listed). */
  const tracked = new Map<string, string>();
  for (const trackingNumber of trackingNumbers) {
    const code = normalize(trackingNumber);
    if (!tracked.has(code) && settings.plausible.test(code)) {
      tracked.set(code, trackingNumber);
    }
  }
  const codes = [...tracked.keys()];
  const snapshots: ParcelSnapshot[] = [];
  const batches: string[][] = [];
  for (let start = 0; start < codes.length; start += size) {
    batches.push(codes.slice(start, start + size));
  }
  const { asked, skipped } = await askEach(
    batches,
    async (batch) => {
      const found = await lookUp(batch);
      for (const code of batch) {
        const snapshot = found.get(code) ?? null;
        if (snapshot !== null) {
          snapshots.push(asTracked(snapshot, tracked.get(code) ?? code));
        }
      }
    },
    (batch) => batch.map((code) => tracked.get(code) ?? code),
  );
  return { snapshots, complete: false, ...(skipped ? { asked } : {}) };
}

/**
 * Sends one request and returns the parsed JSON of a 200 answer. Statuses in `notFound` give
 * null; every other status is a transient failure (rate limits are raised by the HTTP layer).
 */
export async function requestJson(
  http: ProviderHttp,
  url: URL,
  carrier: string,
  options: RequestOptions & { readonly notFound?: readonly number[] } = {},
): Promise<unknown> {
  const response: HttpResponse = await http.request(url, {
    ...options,
    headers: { accept: "application/json", ...options.headers },
  });
  if (options.notFound?.includes(response.status) === true) {
    return null;
  }
  if (response.status !== 200) {
    throw new TransientError(`${carrier} answered HTTP ${response.status}.`);
  }
  return readJson(response, carrier);
}
