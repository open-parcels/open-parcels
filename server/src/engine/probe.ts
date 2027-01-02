import type { Kysely } from "kysely";
import type { Logger } from "pino";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import type { ParcelSnapshot } from "../provider/api.js";
import { redactText } from "../log/redact.js";
import { MAX_TRACKING_NUMBER_LENGTH } from "../provider/manifest.js";
import { acceptingProviders, normalizedNumber } from "./accepts.js";
import { withoutPlaceholders } from "./placeholders.js";
import { delayAfterFailure } from "./policy.js";
import type { ProviderRegistry, RegisteredProvider } from "./registry.js";
import { classify, type ConnectionRunner } from "./runner.js";
import { RUNNABLE_STATES } from "./scheduler.js";

/** What one provider said about a number when asked directly (`probeNumber`). */
export type ProbeAnswer =
  | {
      readonly provider: string;
      readonly connection_id: string;
      readonly outcome: "found" | "empty" | "not_found" | "not_asked";
      /** What the provider returned, exactly: nothing is stored or merged. */
      readonly snapshots: ParcelSnapshot[];
      /** Why the provider chose to do nothing (`FetchResult.idle`). */
      readonly idle?: string;
    }
  | {
      readonly provider: string;
      readonly connection_id: string | null;
      readonly outcome: "no_connection" | "waiting" | "failed";
      /** `waiting`: the carrier's pause (a 429, a captcha) ends then; nothing was asked. */
      readonly until?: string;
      /** `failed`: the failure kind and its (redacted) message. */
      readonly error?: { readonly kind: string; readonly message: string };
    };

export interface ProbeDeps {
  readonly db: Kysely<Database>;
  readonly registry: ProviderRegistry;
  readonly runner: ConnectionRunner;
  readonly clock: Clock;
  readonly logger: Logger;
}

/** Thrown for a provider id that is not installed or cannot track. */
export class UnknownProbeProviderError extends Error {
  override readonly name = "UnknownProbeProviderError";
}

/**
 * Asks installed providers about a tracking number without a parcel, for admins and agents testing
 * a provider: `providerId`, or every provider whose `tracking.accepts` takes the number. Each is
 * asked through its own tracking connection (its config, secret and session), forced past its
 * recheck interval. No parcel, link, scan or unknown-value report is stored; a session change
 * is, like after a run: a token rotated or an app instance registered during the probe is the
 * connection's from then on, or its next run would be refused or register again (AU-1-12, AU-3-10). The upstream's limits still hold: requests go through the shared per-host pacing, a
 * connection in a carrier's pause is not asked (`waiting`), and a 429 or captcha here pauses the
 * connection as it would after a run. Placeholder scans (`tracking.placeholders`) are dropped as
 * in a run, so the outcome is what a run would make of the answer.
 */
export async function probeNumber(
  deps: ProbeDeps,
  raw: string,
  providerId?: string,
): Promise<ProbeAnswer[]> {
  const number = normalizedNumber(raw);
  if (number.length === 0 || number.length > MAX_TRACKING_NUMBER_LENGTH) return [];
  let providers: RegisteredProvider[];
  if (providerId === undefined) {
    const accepting = await acceptingProviders(deps.registry, number);
    providers = accepting.flatMap((item) => deps.registry.get(item.providerId) ?? []);
  } else {
    const provider = deps.registry.get(providerId);
    if (provider?.canTrack !== true) {
      throw new UnknownProbeProviderError(`No installed provider ${providerId} that tracks.`);
    }
    providers = [provider];
  }
  return Promise.all(providers.map((provider) => probeOne(deps, provider, number)));
}

async function probeOne(
  deps: ProbeDeps,
  provider: RegisteredProvider,
  number: string,
): Promise<ProbeAnswer> {
  const id = provider.manifest.id;
  if (!deps.registry.isOn(id)) {
    return { provider: id, connection_id: null, outcome: "no_connection" };
  }
  const row = await deps.db
    .selectFrom("connections")
    .selectAll()
    .where("provider", "=", id)
    .where("kind", "=", "tracking")
    .where("state", "in", RUNNABLE_STATES)
    .orderBy("created_at")
    .executeTakeFirst();
  if (row === undefined) return { provider: id, connection_id: null, outcome: "no_connection" };
  const log = deps.logger.child({ provider: id, connection: row.id, probe: true });
  try {
    return await deps.runner.exclusive(row.id, async (): Promise<ProbeAnswer> => {
      // Read inside the lock: a run that just ended may have paused the connection (AU-1-12).
      const current = await deps.db
        .selectFrom("connections")
        .select("backoff_until")
        .where("id", "=", row.id)
        .executeTakeFirst();
      const until = current?.backoff_until ?? null;
      if (until !== null && Date.parse(until) > deps.clock.now().getTime()) {
        return { provider: id, connection_id: row.id, outcome: "waiting", until };
      }
      const { base, config, secret } = deps.runner.contextFor(row, provider, log);
      const result = withoutPlaceholders(
        provider.manifest,
        await provider.track(
          {
            ...base,
            forced: [number],
            reportUnknown: () => undefined,
          },
          config,
          secret,
          [number],
        ),
      );
      const snapshots = result.snapshots.filter((found) => found.trackingNumber === number);
      const asked = result.asked === undefined || result.asked.includes(number);
      const outcome = !asked
        ? "not_asked"
        : snapshots.some((found) => found.empty !== true)
          ? "found"
          : snapshots.length > 0
            ? "empty"
            : "not_found";
      return {
        provider: id,
        connection_id: row.id,
        outcome,
        snapshots,
        ...(result.idle === undefined ? {} : { idle: result.idle }),
      };
    });
  } catch (error) {
    const failure = classify(error);
    if (failure.kind === "rate_limited" || failure.kind === "captcha") {
      await pause(deps, row.id, failure.kind, failure.retryAfterSeconds);
    }
    const message = error instanceof Error ? redactText(error.message) : "";
    log.warn({ failure: failure.kind }, "Asking a provider directly failed.");
    return {
      provider: id,
      connection_id: row.id,
      outcome: "failed",
      error: { kind: failure.kind, message },
    };
  }
}

/** A carrier's 429 or captcha during a probe pauses its connection, as after a run. */
async function pause(
  deps: ProbeDeps,
  connectionId: string,
  kind: "rate_limited" | "captcha",
  retryAfterSeconds?: number,
): Promise<void> {
  const delay = delayAfterFailure(kind, 1, retryAfterSeconds) ?? 0;
  const until = new Date(deps.clock.now().getTime() + delay).toISOString();
  await deps.db
    .updateTable("connections")
    .set({ backoff_until: until, next_run_at: until, updated_at: isoNow(deps.clock) })
    .where("id", "=", connectionId)
    .where((eb) => eb.or([eb("backoff_until", "is", null), eb("backoff_until", "<", until)]))
    .execute();
}
