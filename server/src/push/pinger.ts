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

type Outcome = "ok" | "gone" | "failed";

function outcomeOf(status: number): Outcome {
  if (status >= 200 && status < 300) return "ok";
  return status === 404 || status === 410 ? "gone" : "failed";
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
 * polling. The message carries no parcel data. Pings are coalesced per endpoint.
 */
export class PushPinger {
  /** When each endpoint was last pinged, by the clock. */
  readonly #lastSent = new Map<string, number>();
  readonly #trailing = new Map<string, NodeJS.Timeout>();
  #unsubscribe: (() => void) | undefined;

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
    this.#unsubscribe?.();
    for (const timer of this.#trailing.values()) clearTimeout(timer);
    this.#trailing.clear();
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
    const timer = setTimeout(() => {
      this.#trailing.delete(row.id);
      this.#pingLater(row.id).catch((error: unknown) => {
        this.deps.logger.error({ err: error }, "Sending a push ping failed.");
      });
    }, wait);
    timer.unref();
    this.#trailing.set(row.id, timer);
  }

  /** A trailing ping: the endpoint may have been replaced or removed meanwhile. */
  async #pingLater(id: string): Promise<void> {
    const row = await this.deps.store.get(id);
    if (row !== undefined) await this.#ping(row);
  }

  async #ping(row: PushEndpointRow): Promise<void> {
    this.#lastSent.set(row.id, this.deps.clock.now().getTime());
    const outcome = await this.#send(row);
    if (outcome === "ok") {
      await this.deps.store.succeeded(row);
      return;
    }
    this.deps.logger.warn(
      { host: hostOf(row.endpoint), outcome },
      outcome === "gone" ? "Push endpoint is gone; removing it." : "Push ping failed.",
    );
    await (outcome === "gone" ? this.deps.store.gone(row) : this.deps.store.failed(row));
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
      return outcomeOf(response.status);
    } catch {
      return "failed";
    }
  }
}
