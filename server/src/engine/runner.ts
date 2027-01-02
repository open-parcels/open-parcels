import { sql, type Kysely } from "kysely";
import type { Logger } from "pino";
import { isoNow, type Clock } from "../clock.js";
import { DecryptionError, type SecretBox } from "../crypto/secrets.js";
import type { Database, ConnectionRow } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import {
  CaptchaError,
  PageChangedError,
  RateLimitedError,
  SignInRejectedError,
  TransientError,
  type FetchResult,
  type HomePostcode,
  type LiveReading,
  type LiveTarget,
  type ProviderLogger,
  type SessionStore,
} from "../provider/api.js";
import { CONFIG_REASONS } from "../provider/errors.js";
import { coreHttp, type HostLimiter, type ProviderHttp } from "../provider/http.js";
import { redactText } from "../log/redact.js";
import type { FetchLike } from "../net/guarded-fetch.js";
import { homeFor } from "./linking.js";
import { KeyedMutex } from "./locks.js";
import { withoutPlaceholders } from "./placeholders.js";
import type { FailureKind } from "./policy.js";
import type { LiveTargetOfParcel, Reconciler } from "./reconciler.js";
import {
  InvalidConnectionConfigError,
  type BaseContext,
  type ProviderRegistry,
  type RegisteredProvider,
} from "./registry.js";
import { secretAad, sessionAad } from "./connections.js";
import { cause, type StateCause } from "./state-reason.js";
import { recordUnknown } from "./vocab.js";

/** What a connection says while its provider is switched off (#33). */
const SWITCHED_OFF = "This provider is switched off under Carrier plugins.";

export type RunOutcome =
  | {
      readonly ok: true;
      readonly created: number;
      readonly updated: number;
      readonly events: number;
      readonly liveTargets: readonly LiveTargetOfParcel[];
      /** Why the provider did nothing, when it chose to; such a run is not a success. */
      readonly idle?: string;
      /** The provider asked to be run again this soon (`FetchResult.askAgainInMs`). */
      readonly askAgainInMs?: number;
    }
  | {
      readonly ok: false;
      readonly kind: FailureKind;
      readonly why: StateCause;
      readonly retryAfterSeconds?: number;
    };

export interface RunnerDeps {
  readonly db: Kysely<Database>;
  readonly registry: ProviderRegistry;
  readonly secrets: SecretBox;
  readonly reconciler: Reconciler;
  readonly limiter: HostLimiter;
  readonly bus: EventBus;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly fetchImpl?: FetchLike;
  /** The owner's home postcode (Settings → Home), handed to providers that declare it. */
  readonly home?: () => HomePostcode | null;
  /**
   * Links parcels to every source that accepts their number (`relinkSources`), one pass at a time
   * (`singleFlight`); run after every connection run.
   */
  readonly relink: () => Promise<unknown>;
}

export function classify(error: unknown): {
  kind: FailureKind;
  why: StateCause;
  retryAfterSeconds?: number;
} {
  if (error instanceof SignInRejectedError) {
    return { kind: "sign_in_rejected", why: cause("sign_in_rejected") };
  }
  if (error instanceof RateLimitedError) {
    return {
      kind: "rate_limited",
      why: cause("rate_limited"),
      ...(error.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: error.retryAfterSeconds }),
    };
  }
  if (error instanceof CaptchaError) {
    return { kind: "captcha", why: cause("captcha") };
  }
  if (error instanceof InvalidConnectionConfigError) {
    // A settings problem many providers share is shown by its code, in the client's language.
    const shared = CONFIG_REASONS.find((reason) => reason === error.values["config_reason"]);
    return { kind: "invalid_config", why: cause(shared ?? "invalid_config", error.message) };
  }
  if (error instanceof PageChangedError) {
    // The carrier's page no longer looks as the provider expects: asking again soon only repeats
    // it. It pauses like a captcha (6 hours) instead of retrying every 45 minutes (AU-1-8).
    return { kind: "captcha", why: cause("update_failed", redactText(error.message)) };
  }
  if (error instanceof DecryptionError) {
    return { kind: "sign_in_rejected", why: cause("sign_in_unreadable") };
  }
  if (error instanceof TransientError) {
    // The provider said what broke (an HTTP status, a changed response); pass it on, scrubbed.
    return { kind: "transient", why: cause("update_failed", redactText(error.message)) };
  }
  return { kind: "transient", why: cause("update_failed") };
}

interface TrackedParcel {
  readonly id: string;
  readonly tracking_number: string;
  readonly carrier: string;
  /** 1: asked whatever the provider's recheck interval says (migration 0054). */
  readonly ask_now: number;
}

/**
 * A tracking source's answers, each filed under the carrier of the parcel it was asked about: every
 * source that accepts a number answers for that one parcel (decision record 0008).
 */
function underParcelCarrier(result: FetchResult, tracked: readonly TrackedParcel[]): FetchResult {
  // One number may be tracked under two carriers (two parcels): each gets the answer (AU-1-68).
  const carriersOf = new Map<string, string[]>();
  for (const parcel of tracked) {
    const carriers = carriersOf.get(parcel.tracking_number) ?? [];
    if (!carriers.includes(parcel.carrier)) carriers.push(parcel.carrier);
    carriersOf.set(parcel.tracking_number, carriers);
  }
  return {
    ...result,
    snapshots: result.snapshots.flatMap((found) => {
      const carriers = carriersOf.get(found.trackingNumber);
      return carriers === undefined ? [found] : carriers.map((carrier) => ({ ...found, carrier }));
    }),
  };
}

/** Runs one connection: calls its provider and hands the result to the reconciler. */
export class ConnectionRunner {
  #reports: Promise<void> = Promise.resolve();
  /** At most one request at a time per account: runs, live reads and sign-in steps queue here. */
  readonly #locks = new KeyedMutex();

  constructor(private readonly deps: RunnerDeps) {}

  /** Runs `work` while holding the connection's lock; sign-in steps go through this too. */
  async exclusive<T>(connectionId: string, work: () => Promise<T>): Promise<T> {
    return this.#locks.exclusive(connectionId, work);
  }

  /** Holds the connection's lock until the returned function is called (a job, between pages). */
  acquire(connectionId: string): Promise<() => void> {
    return this.#locks.acquire(connectionId);
  }

  async run(connectionId: string): Promise<RunOutcome> {
    return this.exclusive(connectionId, () => this.#run(connectionId));
  }

  async #run(connectionId: string): Promise<RunOutcome> {
    const { db, registry } = this.deps;
    const row = await db
      .selectFrom("connections")
      .selectAll()
      .where("id", "=", connectionId)
      .executeTakeFirst();
    const provider = row === undefined ? undefined : registry.get(row.provider);
    if (row === undefined || provider === undefined) {
      return {
        ok: false,
        kind: "invalid_config",
        why: cause("provider_missing"),
      };
    }
    if (!registry.isOn(row.provider)) {
      return { ok: true, created: 0, updated: 0, events: 0, liveTargets: [], idle: SWITCHED_OFF };
    }
    const log = this.deps.logger.child({ provider: row.provider, connection: row.id });
    try {
      const { result, asked, empty } = await this.#fetch(row, provider, log);
      if (result.idle !== undefined) {
        // Nothing was asked, so nothing is reconciled: an empty answer must not count as "not found".
        return { ok: true, created: 0, updated: 0, events: 0, liveTargets: [], idle: result.idle };
      }
      // Let this run's unknown-value reports land before its result is applied.
      await this.#reports;
      const summary = await this.deps.reconciler.ingest(row.id, result, asked, { empty });
      await this.#asked(row.id, asked);
      await this.#relink(log);
      if (asked.length > 0) {
        // Counts only: the codes themselves never go to the log.
        log.info(
          { asked: summary.asked, found: summary.found },
          "Asked the carrier about tracked codes.",
        );
      }
      if (result.blocked === "captcha") {
        // Stored above; the connection still pauses as after a captcha that ended the run.
        log.warn({ failure: "captcha" }, "Connection run stored, then paused: a captcha.");
        return { ok: false, kind: "captcha", why: cause("captcha") };
      }
      return {
        ok: true,
        ...summary,
        ...(result.askAgainInMs === undefined ? {} : { askAgainInMs: result.askAgainInMs }),
      };
    } catch (error) {
      const classified = classify(error);
      // Nothing was ever stored, so nothing was rejected: the connection simply awaits its sign-in.
      const outcome =
        classified.kind === "sign_in_rejected" &&
        row.secret_blob === null &&
        row.session_blob === null
          ? { ...classified, why: cause("not_signed_in_yet") }
          : classified;
      if (outcome.kind === "transient" && !(error instanceof TransientError)) {
        // Not a failure the provider signalled: most likely a bug. Keep the stack for diagnosis.
        log.error({ err: error }, "Connection run failed unexpectedly.");
      } else {
        log.warn(
          { failure: outcome.kind, error: error instanceof Error ? error.message : String(error) },
          "Connection run failed.",
        );
      }
      return { ok: false, ...outcome };
    }
  }

  /** The forced lookups of this run are done: those parcels are asked on the usual terms again. */
  async #asked(connectionId: string, parcelIds: readonly string[]): Promise<void> {
    if (parcelIds.length === 0) return;
    await this.deps.db
      .updateTable("parcel_connections")
      .set({ ask_now: 0 })
      .where("connection_id", "=", connectionId)
      .where("parcel_id", "in", parcelIds)
      .where("ask_now", "=", 1)
      .execute();
  }

  /**
   * Parcels a run brought (or that wait from before) gain every source that accepts them. The run
   * itself is stored by then: a failing pass is logged, never the run's failure.
   */
  async #relink(log: Logger): Promise<void> {
    try {
      await this.deps.relink();
    } catch (error) {
      log.error({ err: error }, "Linking parcels to their sources failed.");
    }
  }

  /**
   * A rate-limited HTTP client for a provider, for work outside a connection run (sign-in), held
   * to the hosts its manifest allows for this config.
   */
  httpFor(provider: RegisteredProvider, rawConfig: unknown): ProviderHttp {
    return coreHttp(
      provider.http,
      provider.hostsFor(rawConfig),
      this.deps.limiter,
      this.deps.clock,
      this.deps.fetchImpl,
    );
  }

  /**
   * Reads one live courier map. Errors propagate to the live tracker, which owns the retry rules;
   * none of them ever triggers a new sign-in here.
   */
  async readLive(connectionId: string, target: LiveTarget): Promise<LiveReading | null> {
    return this.exclusive(connectionId, () => this.#readLive(connectionId, target));
  }

  async #readLive(connectionId: string, target: LiveTarget): Promise<LiveReading | null> {
    const row = await this.deps.db
      .selectFrom("connections")
      .selectAll()
      .where("id", "=", connectionId)
      .executeTakeFirst();
    const provider = row === undefined ? undefined : this.deps.registry.get(row.provider);
    const on = row !== undefined && this.deps.registry.isOn(row.provider);
    if (!on || provider?.canReadLive !== true) {
      return null;
    }
    const { base, config, secret } = this.contextFor(
      row,
      provider,
      this.deps.logger.child({ provider: row.provider, connection: row.id, live: true }),
    );
    return provider.readLive(base, config, secret, target);
  }

  /**
   * Runs the provider; for a tracking connection also returns the ids of the parcels it asked
   * about, and of those it knows but had nothing to say about (`ParcelSnapshot.empty`).
   */
  async #fetch(
    row: ConnectionRow,
    provider: RegisteredProvider,
    log: Logger,
  ): Promise<{ result: FetchResult; asked: readonly string[]; empty: readonly string[] }> {
    const { base, config, secret } = this.contextFor(row, provider, log);
    if (row.kind !== "tracking") {
      return { result: await provider.fetchAccount(base, config, secret), asked: [], empty: [] };
    }
    const tracked = await this.#trackedParcels(row.id);
    if (tracked.length === 0) {
      return { result: { snapshots: [], complete: false }, asked: [], empty: [] };
    }
    const forced = tracked
      .filter((parcel) => parcel.ask_now === 1)
      .map((parcel) => parcel.tracking_number);
    const carriers = Object.fromEntries(
      tracked.map((parcel) => [parcel.tracking_number, parcel.carrier]),
    );
    const answer = withoutPlaceholders(
      provider.manifest,
      await provider.track(
        { ...base, forced, carriers },
        config,
        secret,
        tracked.map((parcel) => parcel.tracking_number),
      ),
    );
    const result = underParcelCarrier(answer, tracked);
    const really = result.asked === undefined ? undefined : new Set(result.asked);
    const emptyNumbers = new Set(
      result.snapshots.filter((found) => found.empty === true).map((found) => found.trackingNumber),
    );
    const asked = tracked.filter(
      (parcel) => really === undefined || really.has(parcel.tracking_number),
    );
    return {
      result,
      asked: asked.map((parcel) => parcel.id),
      empty: asked
        .filter((parcel) => emptyNumbers.has(parcel.tracking_number))
        .map((parcel) => parcel.id),
    };
  }

  /** What a provider call for this connection gets: the core's side of its context, config and secret. */
  contextFor(
    row: ConnectionRow,
    provider: RegisteredProvider,
    log: Logger,
  ): { base: BaseContext; config: unknown; secret: unknown } {
    const secret =
      row.secret_blob === null
        ? null
        : this.deps.secrets.decryptJson(row.secret_blob, secretAad(row.id));
    const config = JSON.parse(row.config) as unknown;
    const base: BaseContext = {
      connectionId: row.id,
      http: this.httpFor(provider, config),
      clock: this.deps.clock,
      logger: this.#providerLogger(log),
      session: this.#sessionStore(row),
      home: homeFor(provider, this.deps.home?.() ?? null),
      reportUnknown: (kind, key) => {
        // Reports are written one after another (two reports of a new key would otherwise race
        // into a duplicate insert) and never fail the run.
        this.#reports = this.#reports
          .then(() => this.#reportUnknown(row.provider, kind, key, log))
          .catch((error: unknown) => {
            log.error({ err: error }, "Recording an unrecognised value failed.");
          });
      },
    };
    return { base, config, secret };
  }

  async #trackedParcels(connectionId: string): Promise<TrackedParcel[]> {
    return (
      this.deps.db
        .selectFrom("parcel_connections")
        .innerJoin("parcels", "parcels.id", "parcel_connections.parcel_id")
        .select([
          "parcels.id",
          "parcels.tracking_number",
          "parcels.carrier",
          "parcel_connections.ask_now",
        ])
        .where("parcel_connections.connection_id", "=", connectionId)
        // Unticked by the owner: never asked about this parcel again (decision record 0008).
        .where("parcel_connections.ignored", "=", 0)
        // A source that keeps missing the parcel is held back for a while, never dropped; asked
        // by hand (or just linked) it asks at once.
        .where((eb) =>
          eb.or([
            eb("parcel_connections.ask_now", "=", 1),
            eb("parcel_connections.next_ask_at", "is", null),
            eb("parcel_connections.next_ask_at", "<=", isoNow(this.deps.clock)),
          ]),
        )
        .where("parcels.delivered", "=", 0)
        // Marked delivered by hand: the owner closed it, so the carrier is not asked any more.
        .where((eb) =>
          eb.or([
            eb("parcels.manual_status", "is", null),
            eb("parcels.manual_status", "!=", "delivered"),
          ]),
        )
        .where("parcels.archived_at", "is", null)
        // A provider that cannot ask about all of them on one run starts at the top: just added or
        // asked by hand, then the courier's round of today, then the longest due (0008 §7).
        .orderBy("parcel_connections.ask_now", "desc")
        .orderBy(sql`parcels.status = 'out_for_delivery'`, "desc")
        .orderBy("parcel_connections.next_ask_at")
        .orderBy("parcels.first_seen_at", "desc")
        .execute()
    );
  }

  #providerLogger(log: Logger): ProviderLogger {
    return {
      debug: (context, message) => {
        log.debug(context, message);
      },
      info: (context, message) => {
        log.info(context, message);
      },
      warn: (context, message) => {
        log.warn(context, message);
      },
    };
  }

  #sessionStore(row: ConnectionRow): SessionStore {
    let cached: unknown =
      row.session_blob === null
        ? undefined
        : this.deps.secrets.decryptJson(row.session_blob, sessionAad(row.id));
    return {
      load: () => cached,
      save: async (value) => {
        cached = value;
        await this.deps.db
          .updateTable("connections")
          .set({
            session_blob: this.deps.secrets.encryptJson(value, sessionAad(row.id)),
            updated_at: isoNow(this.deps.clock),
          })
          .where("id", "=", row.id)
          .execute();
      },
    };
  }

  async #reportUnknown(provider: string, kind: string, key: string, log: Logger): Promise<void> {
    await recordUnknown(this.deps, { provider, kind, key }, log);
  }
}
