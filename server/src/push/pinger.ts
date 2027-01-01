import type { Logger } from "pino";
import type { Clock } from "../clock.js";
import type { EventBus } from "../events/bus.js";
import type { EventType } from "../events/types.js";
import type { FetchLike } from "../net/guarded-fetch.js";
import { userAgent } from "../version.js";
import type { PushEndpointRow, PushEndpointStore } from "./endpoints.js";

/** At most one ping per endpoint in this window; a change within it gets one trailing ping. */
export const PUSH_INTERVAL_MS = 30_000;
const TIMEOUT_MS = 15_000;
/** Waits before a failed ping is sent again: without one the app misses the change until the next. */
export const PUSH_RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000] as const;
/** The longest pause a push service may ask for before a ping is given up. */
const MAX_WAIT_MS = 60 * 60_000;
/** How long the push service keeps an undelivered ping (RFC 8030 §5.2). */
const PING_TTL_SECONDS = 3600;
/** Events that change nothing an app shows: no reason to wake a phone. */
const QUIET_TYPES: ReadonlySet<EventType> = new Set(["token.used", "job.progress"]);

export interface PushPingerDeps {
  readonly store: PushEndpointStore;
  readonly bus: EventBus;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly fetch: FetchLike;
}

interface Outcome {
  /** `refused`: the push service will not take this ping, so sending it again is pointless. */
  readonly result: "ok" | "gone" | "failed" | "refused";
  /** Why it failed, for the log: an HTTP status or an error code, never the address. */
  readonly reason: string;
  /** How long the push service asks to wait (Retry-After), when it does. */
  readonly waitMs?: number;
}

function outcomeOf({ status, headers }: Response): Outcome {
  const reason = `HTTP ${status}`;
  if (status >= 200 && status < 300) return { result: "ok", reason };
  if (status === 404 || status === 410) return { result: "gone", reason };
  if (status === 429) {
    const seconds = Number(headers.get("retry-after") ?? "0");
    return { result: "failed", reason, waitMs: Number.isFinite(seconds) ? seconds * 1000 : 0 };
  }
  return { result: status >= 500 ? "failed" : "refused", reason };
}

/** A network error's code or name; its message may hold the endpoint's address. */
function reasonOf(error: unknown): string {
  for (const source of [error instanceof Error ? error.cause : undefined, error]) {
    if (typeof source === "object" && source !== null && "code" in source) {
      if (typeof source.code === "string") return source.code;
    }
  }
  return error instanceof Error ? error.name : "unknown";
}

/** The endpoint's host for logs: the full address is a secret capability. */
function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "(invalid)";
  }
}

/**
 * UnifiedPush "sync now" pings (RFC 8030 style): when live events arrive, the same ones the event
 * stream sends, every registered endpoint gets an empty JSON message, so the app syncs instead of
 * polling. The message carries no parcel data. Pings are coalesced per endpoint, and a failed one
 * is sent again a few times unless a newer one goes out first.
 */
export class PushPinger {
  /** When each endpoint was last pinged, by the clock. */
  readonly #lastSent = new Map<string, number>();
  readonly #trailing = new Map<string, NodeJS.Timeout>();
  readonly #retries = new Map<string, NodeJS.Timeout>();
  #unsubscribe: (() => void) | undefined;
  #stopped = false;

  constructor(private readonly deps: PushPingerDeps) {}

  start(): void {
    this.#unsubscribe = this.deps.bus.subscribe((event) => {
      if (QUIET_TYPES.has(event.type)) return;
      this.pingAll().catch((error: unknown) => {
        this.deps.logger.error({ err: error }, "Sending push pings failed.");
      });
    });
  }

  stop(): void {
    this.#stopped = true;
    this.#unsubscribe?.();
    for (const timers of [this.#trailing, this.#retries]) {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    }
  }

  /** Pings every endpoint now, or once its window has passed; resolves when the direct ones are sent. */
  async pingAll(): Promise<void> {
    const rows = await this.deps.store.list();
    const ids = new Set(rows.map((row) => row.id));
    for (const id of this.#lastSent.keys()) {
      if (!ids.has(id)) this.#lastSent.delete(id);
    }
    await Promise.all(rows.map((row) => this.#schedule(row)));
  }

  async #schedule(row: PushEndpointRow): Promise<void> {
    if (this.#trailing.has(row.id)) return;
    const now = this.deps.clock.now().getTime();
    const wait = (this.#lastSent.get(row.id) ?? -Infinity) + PUSH_INTERVAL_MS - now;
    if (wait <= 0) {
      await this.#ping(row);
      return;
    }
    this.#pingLater(this.#trailing, row.id, wait, 0);
  }

  /** One ping after `wait`: the endpoint may have been replaced or removed meanwhile. */
  #pingLater(timers: Map<string, NodeJS.Timeout>, id: string, wait: number, retry: number): void {
    // A ping still under way when the server stops must not leave a timer behind.
    if (this.#stopped) return;
    clearTimeout(timers.get(id));
    const send = async (): Promise<void> => {
      const row = await this.deps.store.get(id);
      if (row !== undefined) await this.#ping(row, retry);
    };
    const timer = setTimeout(() => {
      if (timers.get(id) === timer) timers.delete(id);
      send().catch((error: unknown) => {
        this.deps.logger.error({ err: error }, "Sending a push ping failed.");
      });
    }, wait);
    timer.unref();
    timers.set(id, timer);
  }

  /** `retry`: how often this change's ping failed before. */
  async #ping(row: PushEndpointRow, retry = 0): Promise<void> {
    clearTimeout(this.#retries.get(row.id));
    this.#retries.delete(row.id);
    this.#lastSent.set(row.id, this.deps.clock.now().getTime());
    const { result, reason, waitMs } = await this.#send(row);
    if (this.#stopped) return;
    if (result === "ok") {
      await this.deps.store.succeeded(row);
      return;
    }
    const host = hostOf(row.endpoint);
    if (result === "gone") {
      this.deps.logger.warn({ host, reason }, "Push endpoint is gone; removing it.");
      await this.deps.store.gone(row);
      return;
    }
    const planned = result === "failed" ? PUSH_RETRY_MS[retry] : undefined;
    const wait = planned === undefined ? undefined : Math.max(planned, waitMs ?? 0);
    // Longer than the last wait the ping is stale: the next change, or the app itself, comes first.
    const again = wait !== undefined && wait <= MAX_WAIT_MS;
    this.deps.logger.warn({ host, reason, retryInMs: again ? wait : null }, "Push ping failed.");
    // Retries do not count, so a short outage does not drop the endpoint sooner.
    if (retry === 0) await this.deps.store.failed(row);
    // A newer ping that is already waiting says the same.
    if (again && !this.#trailing.has(row.id)) {
      this.#pingLater(this.#retries, row.id, wait, retry + 1);
    }
  }

  async #send(row: PushEndpointRow): Promise<Outcome> {
    try {
      const response = await this.deps.fetch(new URL(row.endpoint), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ttl: String(PING_TTL_SECONDS),
          urgency: "normal",
          "user-agent": userAgent(),
        },
        body: "{}",
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel();
      return outcomeOf(response);
    } catch (error) {
      return { result: "failed", reason: reasonOf(error) };
    }
  }
}
