import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { SESSION_KEY } from "../auth/session";
import { apiUrl } from "./fetcher";
import type { GetApiV1Events200Event } from "./generated";
import { t } from "../i18n";
import { newsOf } from "../toasts/news";
import { showToast } from "../toasts/store";
import type { Parcel, ParcelDetail } from "./types";
import { settingsKey } from "../settings/home";
import { keys } from "./queries";

/** First wait before a stream the server closed is opened again; it doubles up to the maximum. */
const STREAM_RETRY_MS = 5_000;
/** The server sends a `ping` every 25 s; a stream silent for this long is dead. */
export const STREAM_SILENCE_MS = 60_000;
/** Shorter interruptions (a restart, a changed network) show only in the header. */
const STREAM_LOST_MS = 15_000;
const STREAM_RETRY_MAX_MS = 5 * 60_000;

type Reaction =
  | "parcel"
  | "connection"
  | "job"
  | "order"
  | "return"
  | "settings"
  | "backup"
  | "health"
  | "token"
  | "resync"
  | "position";

/**
 * What each message of the stream refreshes. Typed against the server's list (generated from its
 * API document), so a message type the server adds does not compile until it is handled here.
 */
const REACTIONS = {
  "parcel.registered": "parcel",
  "parcel.status_changed": "parcel",
  "parcel.delivered": "parcel",
  "parcel.delivery_time_changed": "parcel",
  "parcel.sending_registered": "parcel",
  "parcel.sending_delivered": "parcel",
  "parcel.updated": "parcel",
  "parcel.live_updated": "parcel",
  "parcel.location_changed": "parcel",
  "parcel.removed": "parcel",
  "parcel.deleted": "parcel",
  "parcel.archived": "parcel",
  // An import job stored a batch of history: the lists and orders it filled.
  "parcel.imported": "parcel",
  "parcel.live_position": "position",
  // Connections: added, renamed, a state change, a finished run (run times, counts), a removal.
  "connection.added": "connection",
  "connection.updated": "connection",
  "connection.state_changed": "connection",
  "connection.run_finished": "connection",
  "connection.removed": "connection",
  // A job queued, started, moved on, paused or finished: the connection cards' job panels.
  "job.queued": "job",
  "job.started": "job",
  "job.progress": "job",
  "job.paused": "job",
  "job.finished": "job",
  // An order created (from an email), renamed, (un)archived by hand, or deleted.
  "order.created": "order",
  "order.updated": "order",
  "order.deleted": "order",
  // A return started or changed: the returns list, its order and the calendar's deadlines.
  "return.created": "return",
  "return.updated": "return",
  "settings.updated": "settings",
  // A backup finished or failed: the backup card and the status page.
  "backup.finished": "backup",
  // The server's health or an inbox's connection changed: the status page.
  "health.changed": "health",
  // A token or token login was used: its "last used" on the tokens page.
  "token.used": "token",
  resync: "resync",
  // Nothing on screen depends on these.
  ping: null,
  "vocab.unknown": null,
  ready: null,
} as const satisfies Record<GetApiV1Events200Event, Reaction | null>;

export type LiveState = "connecting" | "live" | "offline";

/** Live position updates arrive every 30 s per parcel; the lists follow them at most this often. */
export const LIVE_LIST_REFRESH_MS = 60_000;
/**
 * Other parcel events refresh the lists at most this often: a first sync of hundreds of parcels
 * sent one list request per event to every open tab (AU-2-1). The first one goes at once.
 */
const EVENT_LIST_REFRESH_MS = 2_000;

/**
 * Runs `refresh` at once when it has not run for `intervalMs`, otherwise once at the end of that
 * window, so a burst of requests costs at most one run per window and the last one is never lost.
 */
export function throttled(
  refresh: () => void,
  intervalMs: number,
  now: () => number = Date.now,
): { request: () => void; cancel: () => void } {
  let last = Number.NEGATIVE_INFINITY;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const run = (): void => {
    pending = undefined;
    last = now();
    refresh();
  };
  return {
    request: () => {
      const wait = last + intervalMs - now();
      if (wait <= 0) {
        run();
      } else {
        pending ??= setTimeout(run, wait);
      }
    },
    cancel: () => {
      if (pending !== undefined) {
        clearTimeout(pending);
        pending = undefined;
      }
    },
  };
}

interface EventPayload {
  readonly id?: unknown;
  readonly parcel?: { readonly id?: unknown };
  readonly merged_into?: unknown;
}

/**
 * Parcels folded into another one (a shop's parcel into its carrier's) on this page load: the
 * open parcel page follows its parcel there instead of saying "not found" (AU-2-8).
 */
const mergedParcels = new Map<string, string>();

/** Where a deleted parcel went, when it was folded into another one. */
export function mergedInto(parcelId: string): string | undefined {
  return mergedParcels.get(parcelId);
}

function mergedIntoOf(data: string): string | undefined {
  try {
    const target = (JSON.parse(data) as EventPayload).merged_into;
    return typeof target === "string" ? target : undefined;
  } catch {
    return undefined;
  }
}

/** A courier position from `parcel.live_position`; never replayed. */
export interface LivePositionMessage {
  readonly parcel_id: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracy: number | null;
  readonly position_at: string | null;
  readonly stops_away: number | null;
  /** `stops_away` is only a lower bound ("more than N stops"). */
  readonly stops_more: boolean;
  /** km/h over the last positions; null when not known. */
  readonly speed_kmh: number | null;
  /** Kilometres from home, worked out by the server; null without a home. */
  readonly home_km: number | null;
}

const isNumberOrNull = (value: unknown): value is number | null =>
  value === null || typeof value === "number";

export function parseLivePosition(data: string): LivePositionMessage | null {
  try {
    // Every field is checked below; nothing is trusted from the cast (as in `subjectIdOf`).
    const payload = JSON.parse(data) as Partial<Record<keyof LivePositionMessage, unknown>> | null;
    if (typeof payload !== "object" || payload === null) return null;
    const { parcel_id, latitude, longitude, accuracy, position_at, stops_away, stops_more } =
      payload;
    const { speed_kmh, home_km } = payload;
    if (typeof parcel_id !== "string" || typeof latitude !== "number") return null;
    if (typeof longitude !== "number" || !isNumberOrNull(accuracy)) return null;
    if (!isNumberOrNull(stops_away) || !isNumberOrNull(speed_kmh) || !isNumberOrNull(home_km)) {
      return null;
    }
    if (position_at !== null && typeof position_at !== "string") return null;
    if (typeof stops_more !== "boolean") return null;
    return {
      parcel_id,
      latitude,
      longitude,
      accuracy,
      position_at,
      stops_away,
      stops_more,
      speed_kmh,
      home_km,
    };
  } catch {
    return null;
  }
}

/**
 * The parcel with the courier moved to the new position, without asking the server again
 * (OP-061). A parcel not on the road (no `live`) is left alone.
 */
function moveCourier<T extends Parcel>(parcel: T, message: LivePositionMessage): T {
  if (parcel.live === null) return parcel;
  const { latitude, longitude, accuracy, position_at, stops_away, stops_more, speed_kmh, home_km } =
    message;
  return {
    ...parcel,
    live: {
      ...parcel.live,
      latitude,
      longitude,
      accuracy,
      position_at,
      stops_away,
      stops_more,
      speed_kmh,
    },
    location: {
      latitude,
      longitude,
      source: "courier",
      precision: "exact",
      name: null,
      address: null,
      at: position_at,
      home_km,
    },
  };
}

/** `moveCourier` for a parcel's page, whose journey gains the place. */
export function withLivePosition(parcel: ParcelDetail, message: LivePositionMessage): ParcelDetail {
  const moved = moveCourier(parcel, message);
  const { latitude, longitude } = message;
  const last = parcel.courier_track.at(-1);
  if (moved === parcel || (last?.latitude === latitude && last.longitude === longitude)) {
    return moved;
  }
  const at = message.position_at ?? new Date().toISOString();
  const { home_km, speed_kmh } = message;
  const point = { at, latitude, longitude, home_km, speed_kmh };
  return { ...moved, courier_track: [...parcel.courier_track, point] };
}

function subjectIdOf(data: string): string | undefined {
  try {
    const payload = JSON.parse(data) as EventPayload;
    const id = payload.parcel?.id ?? payload.id;
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Subscribes to the server's event stream and refreshes the affected queries. EventSource
 * reconnects by itself and sends `Last-Event-ID`, so nothing is missed across short drops.
 */
export function useLiveUpdates(enabled: boolean): LiveState {
  const client = useQueryClient();
  const [state, setState] = useState<LiveState>("connecting");
  // Bumped to open a new stream after the server closed one for good (OP-043).
  const [generation, setGeneration] = useState(0);
  const closedRuns = useRef(0);
  /** Where a new stream continues, so nothing is missed in between. */
  const lastEventId = useRef("");

  useEffect(() => {
    if (!enabled || state === "live") return undefined;
    const timer = setTimeout(() => {
      const { streamLost: title, streamLostText: text } = t.shell.toasts;
      showToast({ subject: { kind: "app", id: "stream" }, title, text, error: true });
    }, STREAM_LOST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [enabled, state]);

  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") {
      return undefined;
    }
    const since = lastEventId.current === "" ? "" : `?last_event_id=${lastEventId.current}`;
    const stream = new EventSource(apiUrl(`/api/v1/events${since}`), { withCredentials: true });
    let silence: ReturnType<typeof setTimeout> | undefined;
    const heard = (): void => {
      clearTimeout(silence);
      silence = setTimeout(() => {
        // The browser still calls a connection open that died without a word (sleep, Wi-Fi).
        setState("connecting");
        setGeneration((value) => value + 1);
      }, STREAM_SILENCE_MS);
    };
    const refreshLists = (): void => {
      void client.invalidateQueries({ queryKey: keys.parcels });
      void client.invalidateQueries({ queryKey: ["calendar"] });
      // An order's status and archiving follow its parcels.
      void client.invalidateQueries({ queryKey: keys.orders });
    };
    // A live update changes one parcel's courier position, not what the lists show.
    const liveLists = throttled(refreshLists, LIVE_LIST_REFRESH_MS);
    const eventLists = throttled(refreshLists, EVENT_LIST_REFRESH_MS);
    const onParcel = (event: MessageEvent<string>): void => {
      if (event.type === "parcel.live_updated") {
        liveLists.request();
      } else {
        eventLists.request();
      }
      const id = subjectIdOf(event.data);
      if (id !== undefined && event.type === "parcel.deleted") {
        const target = mergedIntoOf(event.data);
        if (target !== undefined) mergedParcels.set(id, target);
        client.removeQueries({ queryKey: keys.parcel(id) });
      } else if (id !== undefined) {
        void client.invalidateQueries({ queryKey: keys.parcel(id) });
      }
    };
    const onConnection = (event: MessageEvent<string>): void => {
      // A carrier's theme comes and goes with its connections.
      if (event.type !== "connection.run_finished") {
        void client.invalidateQueries({ queryKey: keys.themes });
      }
      void client.invalidateQueries({ queryKey: keys.connections });
      void client.invalidateQueries({ queryKey: keys.allConnectionActions });
      void client.invalidateQueries({ queryKey: keys.status });
      // A run may have changed parcels without a parcel event (lookup state, last seen), and a
      // removed connection takes its links with it.
      void client.invalidateQueries({ queryKey: keys.parcels });
    };
    let reopen: ReturnType<typeof setTimeout> | undefined;
    stream.onopen = () => {
      closedRuns.current = 0;
      heard();
      setState("live");
    };
    stream.onerror = () => {
      clearTimeout(silence);
      if (stream.readyState !== EventSource.CLOSED) {
        setState("connecting");
        return;
      }
      // Closed for good (an ended session, a server error on reconnect): ask for the session,
      // which shows the sign-in page when needed, and open a new stream after a growing wait.
      setState("offline");
      void client.invalidateQueries({ queryKey: SESSION_KEY });
      const wait = Math.min(STREAM_RETRY_MS * 2 ** closedRuns.current, STREAM_RETRY_MAX_MS);
      closedRuns.current += 1;
      reopen = setTimeout(() => {
        setGeneration((value) => value + 1);
      }, wait);
    };
    // A changed setting (home, how parcels are named) changes every parcel's view.
    const onSettings = (): void => {
      void client.invalidateQueries({ queryKey: settingsKey });
      void client.invalidateQueries({ queryKey: keys.parcels });
    };
    const onOrder = (event: MessageEvent<string>): void => {
      const id = subjectIdOf(event.data);
      if (id !== undefined && event.type === "order.deleted") {
        client.removeQueries({ queryKey: keys.order(id) });
      }
      // Orders and the parcels that name them.
      void client.invalidateQueries({ queryKey: keys.orders });
      void client.invalidateQueries({ queryKey: keys.parcels });
    };
    const onReturn = (): void => {
      void client.invalidateQueries({ queryKey: keys.returns });
      void client.invalidateQueries({ queryKey: keys.orders });
      void client.invalidateQueries({ queryKey: ["calendar"] });
    };
    const onBackup = (): void => {
      void client.invalidateQueries({ queryKey: keys.backups });
      void client.invalidateQueries({ queryKey: keys.status });
    };
    const onJob = (): void => {
      void client.invalidateQueries({ queryKey: keys.jobs });
      // A job's start and end change what a connection may start next.
      void client.invalidateQueries({ queryKey: keys.allConnectionActions });
    };
    const onHealth = (): void => {
      void client.invalidateQueries({ queryKey: keys.status });
    };
    const onToken = (): void => {
      void client.invalidateQueries({ queryKey: keys.tokens });
      void client.invalidateQueries({ queryKey: keys.logins });
    };
    // The server could not replay what was missed (too old, or a reset database): reload all.
    const onResync = (): void => {
      void client.invalidateQueries();
    };
    const onPosition = (event: MessageEvent<string>): void => {
      const message = parseLivePosition(event.data);
      if (message === null) return;
      client.setQueryData<ParcelDetail>(keys.parcel(message.parcel_id), (parcel) =>
        parcel === undefined ? undefined : withLivePosition(parcel, message),
      );
      // The Live Map.
      client.setQueryData<Parcel[]>(keys.activeParcels, (parcels) =>
        parcels?.map((parcel) =>
          parcel.id === message.parcel_id ? moveCourier(parcel, message) : parcel,
        ),
      );
    };
    const handlers: Record<Reaction, (event: MessageEvent<string>) => void> = {
      parcel: onParcel,
      connection: onConnection,
      job: onJob,
      order: onOrder,
      return: onReturn,
      settings: onSettings,
      backup: onBackup,
      health: onHealth,
      token: onToken,
      resync: onResync,
      position: onPosition,
    };
    for (const [type, reaction] of Object.entries(REACTIONS)) {
      if (reaction !== null) stream.addEventListener(type, handlers[reaction]);
      stream.addEventListener(type, (event: MessageEvent<string>) => {
        heard();
        if (event.lastEventId !== "") lastEventId.current = event.lastEventId;
        const news = newsOf(type, event.data);
        if (news !== null) showToast(news);
      });
    }
    return () => {
      liveLists.cancel();
      eventLists.cancel();
      clearTimeout(reopen);
      clearTimeout(silence);
      stream.close();
    };
  }, [client, enabled, generation]);

  return state;
}
