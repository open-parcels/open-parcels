import type { Kysely } from "kysely";
import type { Logger } from "pino";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import type { LiveState } from "../domain/parcel.js";
import { appendEvent, type EventBus } from "../events/bus.js";
import { announceParcelUpdate } from "../events/changes.js";
import { parcelEventPayload } from "../events/payload.js";
import { courierSpeedKmh } from "../geo/speed.js";
import { recentCourierTrack, recordCourierPosition } from "../parcels/courier-track.js";
import {
  homeKm,
  ParcelRepository,
  type LivePosition,
  type Presentation,
} from "../parcels/repository.js";
import { RateLimitedError, type LiveReading, type LiveTarget } from "../provider/api.js";
import type { ConnectionRunner } from "./runner.js";
import { recordTimeline } from "./timeline.js";

/**
 * Cadence for every parcel in live tracking (its carrier offers a courier map and it is out for
 * delivery, shows a map, or the courier is on the road), until its status changes (owner's
 * decision 2026-12-04), at most `LIVE_CAP_MS` out for delivery. Independent of anyone looking at a
 * map.
 */
export const LIVE_FAST_MS = 30_000;
/** The longest a carrier's Retry-After holds back its live reads. */
const LIVE_MAX_WAIT_MS = 30 * 60_000;
/**
 * Out for delivery this long, counted from the newest `status` timeline entry, the courier map is
 * no longer read until the status changes (owner's decision 2026-12-04); the full polls go on.
 */
export const LIVE_CAP_MS = 8 * 60 * 60_000;
/** Next pass after a pass that crashed outright. */
export const LIVE_RETRY_MS = 5 * 60_000;
/** Failed passes in a row before reading stops until the next full poll, as the carrier's page does. */
const LIVE_MAX_FAILURES = 3;

interface Session {
  readonly state: LiveState;
  readonly stopsAway: number | null;
  readonly stopsMore?: boolean;
}

interface Tracked {
  readonly connectionId: string;
  readonly target: LiveTarget;
}

const onRoad = (session: Session | undefined): boolean =>
  session !== undefined && (session.state === "en_route" || session.state === "next_stop");

export interface LiveDeps {
  readonly db: Kysely<Database>;
  readonly runner: ConnectionRunner;
  readonly bus: EventBus;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Asks for an immediate full poll of a connection, so `delivered` follows within a minute. */
  readonly refreshConnection: (connectionId: string) => Promise<void>;
  readonly presentation: Presentation;
}

/**
 * Follows couriers on the last mile. Readings update the parcel's `live` value; events fire only
 * when a session starts or ends, its state changes, or the stop count changes, never for a
 * position alone. Positions are pushed to clients as ephemeral messages.
 */
export class LiveTracker {
  readonly #targets = new Map<string, Tracked>();
  readonly #sessions = new Map<string, Session>();
  readonly #positions = new Map<string, LivePosition>();
  readonly #failures = new Map<string, number>();
  /** Per connection: no read before this time (a carrier's Retry-After), so others go on (AU-1-11). */
  readonly #notBefore = new Map<string, number>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = true;
  /** A pass is running; a wake meanwhile only sets `#rerun`. */
  #running = false;
  #rerun = false;

  constructor(private readonly deps: LiveDeps) {}

  /** Position overlay for API reads; only set while the courier is en route. */
  position(parcelId: string): LivePosition | undefined {
    return this.#positions.get(parcelId);
  }

  /** Replaces a connection's targets after a full poll; a full poll also lifts the failure stop. */
  setTargets(
    connectionId: string,
    targets: readonly { parcelId: string; target: LiveTarget }[],
  ): void {
    const kept = new Set(targets.map(({ parcelId }) => parcelId));
    const dropped: string[] = [];
    for (const [parcelId, tracked] of this.#targets) {
      if (tracked.connectionId === connectionId) {
        this.#targets.delete(parcelId);
        if (!kept.has(parcelId)) dropped.push(parcelId);
      }
    }
    for (const { parcelId, target } of targets) {
      this.#targets.set(parcelId, { connectionId, target });
    }
    this.#failures.delete(connectionId);
    void this.#retire(connectionId, dropped).catch((error: unknown) => {
      this.deps.logger.error({ err: error }, "Ending dropped live sessions failed.");
    });
    this.wake();
  }

  /**
   * The connection no longer offers a courier map for these parcels (just dropped, or left stored
   * from before a restart): a session still on the road ends with one "ended" transition, and
   * the stored state goes, so no stale "en route" is left behind.
   */
  async #retire(connectionId: string, dropped: readonly string[]): Promise<void> {
    const stored = await this.deps.db
      .selectFrom("live_state")
      .select(["parcel_id", "state", "stops_away"])
      .where("connection_id", "=", connectionId)
      .execute();
    const states = new Map(stored.map((row) => [row.parcel_id, row]));
    for (const parcelId of new Set([...dropped, ...states.keys()])) {
      if (this.#targets.has(parcelId)) continue;
      const row = states.get(parcelId);
      const previous =
        this.#sessions.get(parcelId) ??
        (row === undefined ? undefined : { state: row.state, stopsAway: row.stops_away });
      if (onRoad(previous)) {
        await this.#record(parcelId, previous, null);
      }
      await this.#forget(parcelId);
    }
  }

  start(): void {
    this.#stopped = false;
    void this.restore().catch((error: unknown) => {
      this.deps.logger.error({ err: error }, "Restoring courier positions failed.");
    });
    this.wake();
  }

  /**
   * After a restart, couriers on the road are shown where they were last, and their connections
   * are polled at once: only a full poll brings what reading the courier map needs.
   */
  async restore(): Promise<void> {
    const rows = await this.deps.db
      .selectFrom("live_state")
      .leftJoin("courier_positions", "courier_positions.parcel_id", "live_state.parcel_id")
      .where("live_state.state", "in", ["en_route", "next_stop"])
      .select([
        "live_state.parcel_id",
        "live_state.connection_id",
        "live_state.position_at",
        "courier_positions.latitude",
        "courier_positions.longitude",
      ])
      .orderBy("courier_positions.id")
      .execute();
    const last = new Map(rows.map((row) => [row.parcel_id, row]));
    for (const [parcelId, row] of last) {
      const { latitude, longitude } = row;
      if (latitude === null || longitude === null || this.#positions.has(parcelId)) continue;
      this.#positions.set(parcelId, {
        latitude,
        longitude,
        accuracy: null,
        positionAt: row.position_at,
        speedKmh: null,
      });
    }
    for (const connectionId of new Set(rows.map((row) => row.connection_id))) {
      await this.deps.refreshConnection(connectionId);
    }
  }

  /** Reads a parcel's courier map again although its session ended (asked for by hand). */
  recheck(parcelId: string): void {
    if (!onRoad(this.#sessions.get(parcelId))) this.#sessions.delete(parcelId);
    const connectionId = this.#targets.get(parcelId)?.connectionId;
    if (connectionId !== undefined) this.#failures.delete(connectionId);
    if (this.#timer !== undefined && connectionId !== undefined) this.#schedule(0);
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
  }

  /**
   * Starts a pass soon. There is only ever one chain of passes: a wake while a pass runs asks for
   * one more pass after it instead of starting a second chain, and a wake while the next pass is
   * already scheduled leaves that one in place.
   */
  wake(): void {
    if (this.#stopped) {
      return;
    }
    if (this.#running) {
      this.#rerun = true;
      return;
    }
    if (this.#timer === undefined) {
      this.#schedule(0);
    }
  }

  #schedule(delayMs: number): void {
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
    }
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#run();
    }, delayMs);
    this.#timer.unref();
  }

  /** Whether a wake arrived during the pass; read after the await, where it may have changed. */
  #rerunAsked(): boolean {
    return this.#rerun;
  }

  async #run(): Promise<void> {
    this.#running = true;
    this.#rerun = false;
    let next: number | null;
    try {
      next = await this.pass();
    } catch (error) {
      this.deps.logger.error({ err: error }, "Live tracking pass failed.");
      next = LIVE_RETRY_MS;
    } finally {
      this.#running = false;
    }
    if (this.#stopped) {
      return;
    }
    if (this.#rerunAsked()) {
      // Something changed during the pass (new targets, a wake): look again right away.
      this.#schedule(0);
    } else if (next !== null) {
      this.#schedule(next);
    }
  }

  /** Reads every candidate once. Returns the delay until the next pass, or null when idle. */
  async pass(): Promise<number | null> {
    const candidates = await this.#candidates();
    if (candidates.length === 0) {
      return null;
    }
    const failedConnections = new Set<string>();
    const now = this.deps.clock.now().getTime();
    const waiting = (connectionId: string): boolean =>
      (this.#notBefore.get(connectionId) ?? 0) > now;
    for (const [parcelId, tracked] of candidates) {
      if (failedConnections.has(tracked.connectionId) || waiting(tracked.connectionId)) {
        continue;
      }
      try {
        const reading = await this.deps.runner.readLive(tracked.connectionId, tracked.target);
        await this.#apply(parcelId, tracked.connectionId, reading);
      } catch (error) {
        failedConnections.add(tracked.connectionId);
        if (error instanceof RateLimitedError && error.retryAfterSeconds !== undefined) {
          const wait = Math.min(error.retryAfterSeconds * 1000, LIVE_MAX_WAIT_MS);
          this.#notBefore.set(tracked.connectionId, now + wait);
        }
        this.deps.logger.warn(
          {
            connection: tracked.connectionId,
            error: error instanceof Error ? error.name : "unknown",
          },
          "Reading the courier map failed.",
        );
      }
    }
    const connections = new Set(candidates.map(([, tracked]) => tracked.connectionId));
    for (const connectionId of connections) {
      if (waiting(connectionId) && !failedConnections.has(connectionId)) continue;
      this.#failures.set(
        connectionId,
        failedConnections.has(connectionId) ? (this.#failures.get(connectionId) ?? 0) + 1 : 0,
      );
    }
    // Soon again while any connection may be read; else when the first wait ends.
    const later = [...connections].map((id) => (this.#notBefore.get(id) ?? 0) - now);
    return later.some((ms) => ms <= 0) ? LIVE_FAST_MS : Math.max(LIVE_FAST_MS, Math.min(...later));
  }

  async #candidates(): Promise<[string, Tracked][]> {
    if (this.#targets.size === 0) {
      return [];
    }
    const rows = await this.deps.db
      .selectFrom("parcels")
      .select(["id", "status", "delivered"])
      .where("id", "in", [...this.#targets.keys()])
      .execute();
    // A parcel deleted since its connection's last poll is no longer followed.
    const present = new Set(rows.map((row) => row.id));
    for (const parcelId of [...this.#targets.keys()]) {
      if (!present.has(parcelId)) {
        await this.#forget(parcelId);
      }
    }
    const capped = await this.#capped(rows.map((row) => row.id));
    const result: [string, Tracked][] = [];
    for (const row of rows) {
      const tracked = this.#targets.get(row.id);
      if (
        tracked === undefined ||
        (this.#failures.get(tracked.connectionId) ?? 0) >= LIVE_MAX_FAILURES
      ) {
        continue;
      }
      if (row.delivered === 1) {
        await this.#forget(row.id);
        continue;
      }
      const session = this.#sessions.get(row.id);
      const ended = session !== undefined && !onRoad(session);
      // An ended session is not re-read while the parcel is still listed out for delivery,
      // so one delivery never produces two "ended" transitions.
      if (ended && row.status === "out_for_delivery") {
        continue;
      }
      if (capped.has(row.id)) {
        // A session still on the road ends once, so no "en route" is left behind.
        if (onRoad(session)) await this.#record(row.id, session, null);
        continue;
      }
      if (onRoad(session) || tracked.target.mapShown || row.status === "out_for_delivery") {
        result.push([row.id, tracked]);
      }
    }
    return result;
  }

  /** Parcels whose newest status entry is `out_for_delivery` and at least `LIVE_CAP_MS` old. */
  async #capped(parcelIds: readonly string[]): Promise<Set<string>> {
    if (parcelIds.length === 0) return new Set();
    const newest = await this.deps.db
      .selectFrom("timeline_entries")
      .select(["parcel_id", "value", "at"])
      .where(
        "id",
        "in",
        this.deps.db
          .selectFrom("parcels")
          .select((eb) =>
            eb
              .selectFrom("timeline_entries as entry")
              .select("entry.id")
              .whereRef("entry.parcel_id", "=", "parcels.id")
              .where("entry.kind", "=", "status")
              .orderBy("entry.at", "desc")
              .orderBy("entry.id", "desc")
              .limit(1)
              .as("newest"),
          )
          .where("parcels.id", "in", parcelIds),
      )
      .execute();
    const since = this.deps.clock.now().getTime() - LIVE_CAP_MS;
    const capped = new Set<string>();
    for (const entry of newest) {
      if (
        entry.parcel_id !== null &&
        entry.value === "out_for_delivery" &&
        Date.parse(entry.at) <= since
      ) {
        capped.add(entry.parcel_id);
      }
    }
    return capped;
  }

  async #apply(parcelId: string, connectionId: string, reading: LiveReading | null): Promise<void> {
    const previous = this.#sessions.get(parcelId);
    if (reading === null) {
      if (onRoad(previous)) {
        await this.#record(parcelId, previous, null);
        await this.deps.refreshConnection(connectionId);
      }
      return;
    }
    const session: Session = {
      state: reading.state,
      stopsAway: reading.stopsAway,
      stopsMore: reading.stopsMore === true,
    };
    this.#sessions.set(parcelId, session);
    // The courier is shown until the delivery ends, the last stops included (owner's decision).
    // Events never carry positions, only this ephemeral message does; each new place is kept for
    // the journey on the parcel's page (owner's decision 2026-12-03).
    const hasFix = onRoad(session) && reading.latitude !== null && reading.longitude !== null;
    if (hasFix) {
      await recordCourierPosition(this.deps.db, parcelId, {
        at: reading.positionAt ?? isoNow(this.deps.clock),
        latitude: reading.latitude,
        longitude: reading.longitude,
      });
      const recent = await recentCourierTrack(this.deps.db, parcelId);
      const position: LivePosition = {
        latitude: reading.latitude,
        longitude: reading.longitude,
        accuracy: reading.accuracy,
        positionAt: reading.positionAt,
        speedKmh: courierSpeedKmh(recent, this.deps.clock.now().getTime()),
      };
      this.#positions.set(parcelId, position);
      this.deps.bus.publishEphemeral({
        type: "parcel.live_position",
        payload: {
          parcel_id: parcelId,
          latitude: position.latitude,
          longitude: position.longitude,
          accuracy: position.accuracy,
          position_at: position.positionAt,
          speed_kmh: position.speedKmh,
          home_km: homeKm(this.deps.presentation.home(), {
            latitude: reading.latitude,
            longitude: reading.longitude,
          }),
          stops_away: reading.stopsAway,
          stops_more: reading.stopsMore === true,
        },
      });
    } else if (!onRoad(session)) {
      // On the road without a position (Amazon leaves it out at times), the last one still holds.
      this.#positions.delete(parcelId);
    }
    const changed =
      previous?.state !== session.state ||
      previous.stopsAway !== session.stopsAway ||
      (previous.stopsMore === true) !== (session.stopsMore === true);
    await this.#upsertState(parcelId, connectionId, reading);
    if (changed) {
      await this.#record(parcelId, previous, session, reading);
    }
    if (!onRoad(session) && (previous === undefined || onRoad(previous))) {
      await this.deps.refreshConnection(connectionId);
    }
  }

  async #upsertState(parcelId: string, connectionId: string, reading: LiveReading): Promise<void> {
    const now = isoNow(this.deps.clock);
    const values = {
      connection_id: connectionId,
      state: reading.state,
      stops_away: reading.stopsAway,
      stops_more: reading.stopsMore === true ? 1 : 0,
      message: reading.message,
      position_at: reading.positionAt ?? this.#positions.get(parcelId)?.positionAt ?? null,
      updated_at: now,
    };
    await this.deps.db
      .insertInto("live_state")
      .values({ parcel_id: parcelId, ...values })
      .onConflict((oc) => oc.column("parcel_id").doUpdateSet(values))
      .execute();
  }

  async #record(
    parcelId: string,
    previous: Session | undefined,
    next: Session | null,
    reading: LiveReading | null = null,
  ): Promise<void> {
    if (next === null) {
      this.#sessions.delete(parcelId);
      this.#positions.delete(parcelId);
      await this.deps.db.deleteFrom("live_state").where("parcel_id", "=", parcelId).execute();
    }
    await this.deps.db.transaction().execute(async (trx) => {
      const parcel = await new ParcelRepository(trx, this.deps.presentation).get(parcelId);
      if (parcel === undefined) {
        return;
      }
      if (next !== null) {
        // Kept for the timeline and for learning how long the last stops take.
        await recordTimeline(trx, {
          parcel_id: parcelId,
          at: isoNow(this.deps.clock),
          kind: "live",
          value: next.state,
          stops_away: next.stopsAway,
          stops_more: next.stopsMore === true ? 1 : 0,
          message: reading?.message ?? null,
          // Kept here too (owner's decision 2026-12-02): how far the
          // courier still was is what predicts the last stops best.
          latitude: reading?.latitude ?? null,
          longitude: reading?.longitude ?? null,
        });
      }
      await appendEvent(trx, this.deps.clock, {
        type: "parcel.live_updated",
        parcelId,
        payload: parcelEventPayload(parcel, {
          old_live_state: previous?.state ?? null,
          new_live_state: next?.state ?? null,
          old_stops_away: previous?.stopsAway ?? null,
          new_stops_away: next?.stopsAway ?? null,
        }),
      });
      await announceParcelUpdate(trx, this.deps.clock, parcel, {
        live_state: { old: previous?.state ?? null, new: next?.state ?? null },
        stops_away: { old: previous?.stopsAway ?? null, new: next?.stopsAway ?? null },
      });
    });
    await this.deps.bus.notify();
  }

  async #forget(parcelId: string): Promise<void> {
    this.#targets.delete(parcelId);
    this.#sessions.delete(parcelId);
    this.#positions.delete(parcelId);
    await this.deps.db.deleteFrom("live_state").where("parcel_id", "=", parcelId).execute();
  }
}
