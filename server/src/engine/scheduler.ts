import type { Kysely } from "kysely";
import type { Logger } from "pino";
import { isoNow, type Clock } from "../clock.js";
import type { Database, ConnectionRow } from "../db/schema.js";
import { statusOrUnknown } from "../domain/parcel.js";
import {
  delayAfterFailure,
  nextRunAfterFailure,
  nextRunAfterSuccess,
  staggerMinutes,
  type ActiveParcel,
} from "./policy.js";
import type { LiveTargetOfParcel, Reconciler } from "./reconciler.js";
import type { RunOutcome, ConnectionRunner } from "./runner.js";
import type { ConnectionService } from "./connections.js";
import { cause, NO_CAUSE } from "./state-reason.js";

/** What a run needs of its connection; not the encrypted blobs, which the runner reads itself. */
const DUE_COLUMNS = [
  "id",
  "provider",
  "kind",
  "state",
  "state_reason",
  "carrier_message",
  "consecutive_failures",
  "next_run_at",
] as const satisfies readonly (keyof ConnectionRow)[];
type DueConnection = Pick<ConnectionRow, (typeof DUE_COLUMNS)[number]>;

/** A claimed connection waiting for a free worker, and how to say it is done. */
interface Claim {
  readonly connection: DueConnection;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

/** Upper bound on the timer, so removals are judged and clock changes picked up regularly. */
const MAX_SLEEP_MS = 5 * 60_000;
const DEFAULT_CONCURRENCY = 3;
/** An idle connection keeps running: the reason it had nothing to do may go away (a setting changed). */
const ASK_AGAIN_MIN_MS = 60_000;
const ASK_AGAIN_MAX_MS = 60 * 60_000;

/**
 * The next run after a success: the usual one, or sooner when the provider asked to be run again
 * soon (`FetchResult.askAgainInMs`, held to between a minute and an hour).
 */
export function soonerAgain(usual: Date | null, now: Date, askAgainInMs?: number): Date | null {
  if (askAgainInMs === undefined || !Number.isFinite(askAgainInMs)) return usual;
  const wait = Math.min(Math.max(askAgainInMs, ASK_AGAIN_MIN_MS), ASK_AGAIN_MAX_MS);
  const again = new Date(now.getTime() + wait);
  return usual === null || again < usual ? again : usual;
}

export const RUNNABLE_STATES: readonly ConnectionRow["state"][] = ["ok", "idle", "error"];
/** A scheduler whose last cycle is older than this has stopped looking at its connections. */
export const SCHEDULER_STALL_MS = 3 * MAX_SLEEP_MS;

/** Scheduler error codes; clients show their own text. */
export const SCHEDULER_ERRORS = ["cycle_failed"] as const;
export type SchedulerError = (typeof SCHEDULER_ERRORS)[number];

/** What the status page shows of the scheduler. */
export interface SchedulerStatus {
  readonly running: boolean;
  /** Connection runs in progress now. */
  readonly inFlight: number;
  /** When the last cycle (due runs, then removals) finished; null before the first. */
  readonly lastCycleAt: string | null;
  /** `cycle_failed` when the last cycle failed (the log says why); null when it succeeded. */
  readonly lastError: SchedulerError | null;
}

export interface SchedulerDeps {
  readonly db: Kysely<Database>;
  readonly runner: ConnectionRunner;
  readonly connections: ConnectionService;
  readonly reconciler: Reconciler;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly timeZone: string;
  /** Night-time quiet window, defaults to on. */
  readonly quietWindow?: boolean;
  readonly installId: string;
  readonly concurrency?: number;
  /** Called after each successful run with the parcels the carrier can show on a courier map. */
  readonly onRunSucceeded?: (
    connectionId: string,
    liveTargets: readonly LiveTargetOfParcel[],
  ) => void;
  /** A provider's fixed time between runs, if it has one. */
  readonly pollIntervalOf?: (provider: string) => number | null;
}

/**
 * Decides when each connection runs and runs it. One run per connection at a time, a few connections in
 * parallel. The next run time is stored, so a restart resumes the schedule instead of polling
 * every carrier at once.
 */
export class Scheduler {
  /** Connections queued or running in a cycle. */
  readonly #running = new Set<string>();
  /** Connections whose run has started and not ended. */
  readonly #inFlight = new Set<string>();
  /** Claimed connections no worker has taken yet, in the order they came due. */
  readonly #queue: Claim[] = [];
  #workers = 0;
  #shutDown = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = true;
  #lastCycleAt: string | null = null;
  #lastError: SchedulerError | null = null;

  constructor(private readonly deps: SchedulerDeps) {}

  status(): SchedulerStatus {
    return {
      running: !this.#stopped,
      inFlight: this.#running.size,
      lastCycleAt: this.#lastCycleAt,
      lastError: this.#lastError,
    };
  }

  start(): void {
    this.#stopped = false;
    this.#shutDown = false;
    this.#arm(0);
  }

  stop(): void {
    // A scheduler that ran and stops is shutting down: queued connections no longer start.
    if (!this.#stopped) this.#shutDown = true;
    this.#stopped = true;
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
  }

  /**
   * Resolves once the runs in flight have ended, or after `boundMs`, whichever comes first.
   * After `stop()` no queued connection starts, so this is how long a shutdown waits.
   */
  async settled(boundMs: number): Promise<void> {
    const deadline = Date.now() + boundMs;
    while (this.#inFlight.size > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /** Re-evaluates the timer, e.g. after a connection was asked to run now. */
  wake(): void {
    if (!this.#stopped) {
      this.#arm(0);
    }
  }

  #arm(delayMs: number): void {
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
    }
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#cycle().catch((error: unknown) => {
        this.deps.logger.error({ err: error }, "Scheduler cycle failed.");
        // The error itself goes to the log; clients get a code and show their own text.
        this.#lastError = "cycle_failed";
        if (!this.#stopped) this.#arm(MAX_SLEEP_MS);
      });
    }, delayMs);
    // The scheduler must never keep the process alive on its own.
    this.#timer.unref();
  }

  async #cycle(): Promise<void> {
    const { done } = await this.#claimDue();
    // Looks on while these runs go: one slow carrier must not keep connections that come due
    // meanwhile waiting for it (AU-1-76).
    if (!this.#stopped) this.#arm(await this.#sleepUntilNext());
    await done;
    await this.deps.reconciler.judgeRemovals();
    this.#lastCycleAt = isoNow(this.deps.clock);
    this.#lastError = null;
    if (!this.#stopped) {
      this.#arm(await this.#sleepUntilNext());
    }
  }

  async #sleepUntilNext(): Promise<number> {
    const next = await this.deps.db
      .selectFrom("connections")
      .select((eb) => eb.fn.min("next_run_at").as("next"))
      .where("state", "in", RUNNABLE_STATES)
      .where("kind", "!=", "mail")
      .where("next_run_at", "is not", null)
      // Claimed ones are due already; their run sets their next time.
      .$if(this.#running.size > 0, (qb) => qb.where("id", "not in", [...this.#running]))
      .executeTakeFirst();
    if (next?.next === undefined || next.next === null) {
      return MAX_SLEEP_MS;
    }
    return Math.max(
      0,
      Math.min(MAX_SLEEP_MS, Date.parse(next.next) - this.deps.clock.now().getTime()),
    );
  }

  /** Runs every connection that is due now. Returns how many it queued, once they have run. */
  async runDue(): Promise<number> {
    const { count, done } = await this.#claimDue();
    await done;
    return count;
  }

  /** Queues every connection that is due and not claimed yet; `done` settles once they have run. */
  async #claimDue(): Promise<{ readonly count: number; readonly done: Promise<unknown> }> {
    const due = await this.deps.db
      .selectFrom("connections")
      .select(DUE_COLUMNS)
      .where("state", "in", RUNNABLE_STATES)
      .where("kind", "!=", "mail")
      .where("next_run_at", "<=", isoNow(this.deps.clock))
      .orderBy("next_run_at")
      .execute();
    // Claimed when queued, not when started: a cycle woken while this one runs must not queue the
    // same connections again (AU-1-3).
    const claimed = due.filter((connection) => !this.#running.has(connection.id));
    const runs = claimed.map((connection) => {
      this.#running.add(connection.id);
      return new Promise<void>((resolve, reject) => {
        this.#queue.push({ connection, resolve, reject });
      });
    });
    const done = Promise.all(runs);
    // The caller may look at `done` only later; its failure is still the caller's to handle.
    done.catch(() => undefined);
    const limit = this.deps.concurrency ?? DEFAULT_CONCURRENCY;
    while (this.#workers < limit && this.#workers < this.#queue.length + this.#inFlight.size) {
      this.#workers += 1;
      void this.#work();
    }
    return { count: claimed.length, done };
  }

  /** Runs queued connections one after the other until none is left. */
  async #work(): Promise<void> {
    for (let claim = this.#queue.shift(); claim !== undefined; claim = this.#queue.shift()) {
      const { connection, resolve, reject } = claim;
      try {
        // After stop() nothing new starts.
        if (!this.#shutDown) await this.#runOne(connection);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        this.#running.delete(connection.id);
      }
    }
    this.#workers -= 1;
  }

  /** Whether a queued connection is still due: a run that ended meanwhile may have moved it. */
  async #stillDue(id: string): Promise<boolean> {
    const row = await this.deps.db
      .selectFrom("connections")
      .select(["state", "next_run_at"])
      .where("id", "=", id)
      .executeTakeFirst();
    return (
      row !== undefined &&
      RUNNABLE_STATES.includes(row.state) &&
      row.next_run_at !== null &&
      row.next_run_at <= isoNow(this.deps.clock)
    );
  }

  async #runOne(connection: DueConnection): Promise<void> {
    this.#inFlight.add(connection.id);
    try {
      if (!(await this.#stillDue(connection.id))) return;
      const outcome = await this.deps.runner.run(connection.id);
      await this.#record(connection, outcome);
      // After every run, so clients showing the connection (its last run, next run and counts)
      // refresh even when its state did not change.
      await this.deps.connections.announceRun(connection.id, outcome.ok);
    } finally {
      this.#inFlight.delete(connection.id);
    }
  }

  /**
   * The connection as it is now, after its run: the owner may have disabled it, or asked for a
   * run, while it ran (AU-1-9). Undefined when it was deleted.
   */
  async #current(id: string) {
    return this.deps.db
      .selectFrom("connections")
      .select(["state", "next_run_at"])
      .where("id", "=", id)
      .executeTakeFirst();
  }

  /** The run's own next time, unless a run request during the run set an earlier one. */
  #keepEarlier(
    planned: string | null,
    before: string | null,
    current: string | null,
  ): string | null {
    const requested = current !== before ? current : null;
    if (requested === null) return planned;
    return planned === null || requested < planned ? requested : planned;
  }

  async #record(connection: DueConnection, outcome: RunOutcome): Promise<void> {
    const now = this.deps.clock.now();
    const current = await this.#current(connection.id);
    if (current === undefined) return;
    if (current.state === "disabled") {
      // Disabled during the run: the run's result is no reason to switch it back on.
      await this.deps.db
        .updateTable("connections")
        .set({ last_run_at: now.toISOString() })
        .where("id", "=", connection.id)
        .execute();
      return;
    }
    if (outcome.ok) {
      this.deps.onRunSucceeded?.(connection.id, outcome.liveTargets);
      const usual = nextRunAfterSuccess({
        now,
        timeZone: this.deps.timeZone,
        quietWindow: this.deps.quietWindow ?? true,
        kind: connection.kind,
        staggerMinutes: staggerMinutes(`${this.deps.installId}:${connection.id}`),
        active: await this.#activeParcels(connection.id),
        fixedIntervalMs: this.deps.pollIntervalOf?.(connection.provider) ?? null,
      });
      const next = soonerAgain(usual, now, outcome.askAgainInMs);
      await this.deps.db
        .updateTable("connections")
        .set({
          consecutive_failures: 0,
          backoff_until: null,
          next_run_at: this.#keepEarlier(
            next?.toISOString() ?? null,
            connection.next_run_at,
            current.next_run_at,
          ),
          last_run_at: now.toISOString(),
          // A run that deliberately did nothing is no success to report.
          ...(outcome.idle === undefined ? { last_ok_at: now.toISOString() } : {}),
        })
        .where("id", "=", connection.id)
        .execute();
      const state = outcome.idle === undefined ? "ok" : "idle";
      const why =
        outcome.idle === undefined
          ? NO_CAUSE
          : outcome.idle === null
            ? cause("provider_switched_off")
            : cause("provider_idle", outcome.idle);
      if (
        connection.state !== state ||
        connection.state_reason !== why.reason ||
        connection.carrier_message !== why.carrierMessage
      ) {
        await this.deps.connections.setState(connection.id, state, why);
      }
      return;
    }
    const failures = connection.consecutive_failures + 1;
    const delay = delayAfterFailure(outcome.kind, failures, outcome.retryAfterSeconds);
    const next =
      delay === null
        ? null
        : nextRunAfterFailure(
            {
              now,
              timeZone: this.deps.timeZone,
              quietWindow: this.deps.quietWindow ?? true,
              staggerMinutes: staggerMinutes(`${this.deps.installId}:${connection.id}`),
              fixedIntervalMs: this.deps.pollIntervalOf?.(connection.provider) ?? null,
            },
            delay,
          ).toISOString();
    await this.deps.db
      .updateTable("connections")
      .set({
        consecutive_failures: failures,
        // A wait the carrier imposed (its 429, a captcha) binds manual syncs too; our own retry
        // delay after a network error does not, so the user can always try again by hand.
        backoff_until: outcome.kind === "rate_limited" || outcome.kind === "captcha" ? next : null,
        // A carrier's wait (429, captcha) binds a run request made during the run as well.
        next_run_at:
          outcome.kind === "rate_limited" || outcome.kind === "captcha"
            ? next
            : this.#keepEarlier(next, connection.next_run_at, current.next_run_at),
        last_run_at: now.toISOString(),
      })
      .where("id", "=", connection.id)
      .execute();
    await this.deps.connections.setState(
      connection.id,
      outcome.kind === "sign_in_rejected" ? "needs_sign_in" : "error",
      outcome.why,
    );
  }

  async #activeParcels(connectionId: string): Promise<ActiveParcel[]> {
    const rows = await this.deps.db
      .selectFrom("parcel_connections")
      .innerJoin("parcels", "parcels.id", "parcel_connections.parcel_id")
      .select(["parcels.status", "parcels.expected_from"])
      .where("parcel_connections.connection_id", "=", connectionId)
      .where("parcels.delivered", "=", 0)
      .where((eb) =>
        eb.or([
          eb("parcels.manual_status", "is", null),
          eb("parcels.manual_status", "!=", "delivered"),
        ]),
      )
      .where("parcels.archived_at", "is", null)
      .where("parcels.removed_at", "is", null)
      .execute();
    return rows.map((row) => ({
      status: statusOrUnknown(row.status),
      expectedFrom: row.expected_from,
    }));
  }
}
