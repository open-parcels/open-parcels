import type { Kysely } from "kysely";
import { DAY_MS, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import { distanceKm, type Point } from "../geo/route-choice.js";
import {
  parseStatus,
  type Parcel,
  type ParcelStatus,
  type Prediction,
  type TimelineEntry,
} from "../domain/parcel.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** Fewer earlier parcels than this say too little to predict from. */
const MIN_SAMPLES = 3;
/** Steps longer before delivery than this are not one trip (a parcel held, a mistaken scan). */
const MAX_DURATION = 21 * DAY_MS;
/** Earlier parcels are learned from for this long. */
const LOOKBACK = 365 * DAY_MS;
/** The learned durations are rebuilt after this long. */
const MODEL_TTL = 30 * MINUTE;

type Model = ReadonlyMap<string, readonly number[]>;

/**
 * How far the courier still was from home, in bands (km): close by, the last stops of a round and
 * a courier still across town take very different times.
 */
const DISTANCE_BANDS = [1, 3, 7, 15, 30] as const;

function band(km: number): string {
  const upper = DISTANCE_BANDS.find((limit) => km < limit);
  return upper === undefined ? `${String(DISTANCE_BANDS.at(-1) ?? 0)}+` : `<${String(upper)}`;
}

interface Step {
  readonly kind: "tracking" | "live";
  readonly at: string;
  readonly text: string | null;
  readonly status: ParcelStatus | null;
  readonly stopsAway: number | null;
  /**
   * Where the parcel is: the scan's place, or for a courier-map update the place of the scan
   * before it (the depot the courier left from). Null when the carrier names none.
   */
  readonly location: string | null;
  /** For a courier-map update: how far the courier was from home, when both are known. */
  readonly distanceKm: number | null;
}

/** Scan texts that differ only in numbers ("2 stops away", dates) are the same step. */
function normalise(text: string): string {
  return text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
}

/** A place as carriers write it: case and spacing do not make another place. */
function place(location: string | null): string | null {
  const text = location?.toLowerCase().replace(/\s+/g, " ").trim() ?? "";
  return text === "" ? null : text;
}

/**
 * The keys a step is learned under, most specific first. A courier-map update: the same stops
 * away with the courier as far from home, then from the same depot, then anywhere, then just as
 * far from home. A scan: the same step at the same place (one depot takes longer than another),
 * then the same step anywhere for this carrier, then for all carriers.
 */
function keysFor(carrier: string, step: Step): string[] {
  const at = place(step.location);
  const here = (key: string) => (at === null ? [] : [`${key}|@${at}`]);
  if (step.kind === "live") {
    if (step.stopsAway === null) return [];
    const stops = `stops|${carrier}|${String(step.stopsAway)}`;
    const far = step.distanceKm === null ? null : `~${band(step.distanceKm)}`;
    return [
      ...(far === null ? [] : [`${stops}|${far}`]),
      ...here(stops),
      stops,
      ...(far === null ? [] : [`near|${carrier}|${far}`]),
      `stops|*|${String(step.stopsAway)}`,
    ];
  }
  const text = step.text === null || step.text.trim() === "" ? null : normalise(step.text);
  const byText = text === null ? null : `text|${carrier}|${text}`;
  const byStatus = step.status === null ? null : `status|${carrier}|${step.status}`;
  return [
    ...(byText === null ? [] : here(byText)),
    ...(byStatus === null ? [] : here(byStatus)),
    ...(byText === null ? [] : [byText]),
    ...(byStatus === null ? [] : [byStatus, `status|*|${step.status ?? ""}`]),
  ];
}

function quantile(sorted: readonly number[], q: number): number {
  const position = (sorted.length - 1) * q;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  const a = sorted[low] ?? 0;
  const b = sorted[high] ?? a;
  return a + (b - a) * (position - low);
}

/** How far a courier position was from home; null without either. */
function fromHome(
  home: Point | null,
  latitude: number | null,
  longitude: number | null,
): number | null {
  if (home === null || latitude === null || longitude === null) return null;
  return distanceKm(home, { latitude, longitude });
}

/** What a key was learned from: the courier's distance, the same place, or the step anywhere. */
function basisOf(key: string): Prediction["basis"] {
  if (key.includes("|~") || key.startsWith("near|")) return "distance";
  return key.includes("|@") ? "place" : "step";
}

/** The step a prediction starts from: the newest scan, or a newer courier-map update. */
function currentStep(timeline: readonly TimelineEntry[], home: Point | null): Step | null {
  let newest: Step | null = null;
  let lastPlace: string | null = null;
  for (const entry of timeline) {
    if (entry.kind === "tracking" && entry.location !== null) lastPlace = entry.location;
    const usable =
      (entry.kind === "tracking" && (entry.status !== null || entry.text !== null)) ||
      // A lower bound ("more than N stops") says too little to predict from.
      (entry.kind === "live" && entry.stops_away !== null && !entry.stops_more);
    if (usable && (newest === null || entry.at >= newest.at)) {
      newest = {
        kind: entry.kind === "live" ? "live" : "tracking",
        at: entry.at,
        text: entry.kind === "live" ? null : entry.text,
        status: entry.status,
        stopsAway: entry.stops_away,
        location: entry.kind === "live" ? lastPlace : entry.location,
        distanceKm: entry.kind === "live" ? fromHome(home, entry.latitude, entry.longitude) : null,
      };
    }
  }
  return newest;
}

/** Whether the learned time is far outside the carrier's or shop's expected window. */
function differs(parcel: Parcel, at: number, now: number): boolean {
  const from = parcel.expected_from ?? parcel.expected_to;
  const to = parcel.expected_to ?? parcel.expected_from;
  if (from === null || to === null) return true;
  const tolerance = Math.max(HOUR, 0.25 * Math.max(0, at - now));
  return at < Date.parse(from) - tolerance || at > Date.parse(to) + tolerance;
}

/**
 * Learns how long parcels take from each step (a scan's text or status, or the courier map's stops
 * away) to delivery, per carrier and for all carriers, from earlier delivered parcels, and
 * predicts when a parcel arrives from its newest step.
 */
export class DeliveryPredictor {
  /** The newest model, for the home its courier distances were measured from. */
  #model: { readonly builtAt: number; readonly home: string; readonly model: Model } | null = null;
  /** The build running now, shared by every request that needs it (AU-1-83). */
  #building: { readonly home: string; readonly model: Promise<Model> } | null = null;

  /** `home` gives the owner's home (settings), from which couriers' distances are measured. */
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly home: () => Point | null = () => null,
  ) {}

  async predict(parcel: Parcel, timeline: readonly TimelineEntry[]): Promise<Prediction | null> {
    if (parcel.delivered || parcel.direction !== "receiving") return null;
    const step = currentStep(timeline, this.home());
    if (step === null) return null;
    const model = await this.#learned();
    const now = this.clock.now().getTime();
    const start = Date.parse(step.at);
    const elapsed = Math.max(0, now - start);
    for (const key of keysFor(parcel.carrier, step)) {
      const all = model.get(key) ?? [];
      // Only parcels that were still on their way after as long as this one has been.
      const left = all.filter((duration) => duration > elapsed);
      if (left.length < MIN_SAMPLES) continue;
      const at = start + quantile(left, 0.5);
      return {
        at: new Date(at).toISOString(),
        from: new Date(start + quantile(left, 0.25)).toISOString(),
        to: new Date(start + quantile(left, 0.75)).toISOString(),
        step: {
          kind: step.kind,
          at: step.at,
          text: step.text,
          status: step.status,
          stops_away: step.stopsAway,
          location: step.location,
          distance_km: step.distanceKm === null ? null : Math.round(step.distanceKm * 10) / 10,
        },
        basis: basisOf(key),
        usual_minutes: Math.round(quantile(all, 0.5) / MINUTE),
        samples: left.length,
        differs: differs(parcel, at, now),
      };
    }
    return null;
  }

  async #learned(): Promise<Model> {
    const now = this.clock.now().getTime();
    const home = JSON.stringify(this.home());
    const known = this.#model;
    if (known?.home === home && now - known.builtAt < MODEL_TTL) return known.model;
    if (this.#building?.home === home) return this.#building.model;
    const model = this.#learn(now);
    const building = { home, model };
    this.#building = building;
    try {
      const learned = await model;
      if (this.#building === building) this.#model = { builtAt: now, home, model: learned };
      return learned;
    } finally {
      if (this.#building === building) this.#building = null;
    }
  }

  async #learn(now: number): Promise<Model> {
    const since = new Date(now - LOOKBACK).toISOString();
    const delivered = this.db
      .selectFrom("parcels")
      .where("delivered", "=", 1)
      .where("direction", "=", "receiving")
      .where("delivered_at", "is not", null)
      .where("delivered_at", ">=", since);
    const [scans, live] = await Promise.all([
      delivered
        .innerJoin("parcel_events", "parcel_events.parcel_id", "parcels.id")
        .select([
          "parcels.id as parcel",
          "parcels.carrier",
          "parcels.delivered_at",
          "parcel_events.at",
          "parcel_events.status",
          "parcel_events.raw_status",
          "parcel_events.location_text",
        ])
        .orderBy("parcel_events.at")
        .execute(),
      delivered
        .innerJoin("timeline_entries", "timeline_entries.parcel_id", "parcels.id")
        .where("timeline_entries.kind", "=", "live")
        .where("timeline_entries.stops_away", "is not", null)
        .where("timeline_entries.stops_more", "=", 0)
        .select([
          "parcels.id as parcel",
          "parcels.carrier",
          "parcels.delivered_at",
          "timeline_entries.at",
          "timeline_entries.stops_away",
          "timeline_entries.latitude",
          "timeline_entries.longitude",
        ])
        .execute(),
    ]);
    // Per parcel and key the newest time the parcel was at that step (a second "out for
    // delivery" after a failed attempt is the one that counts).
    const newest = new Map<string, { readonly key: string; readonly duration: number }>();
    const add = (parcel: string, keys: readonly string[], at: string, deliveredAt: string) => {
      const duration = Date.parse(deliveredAt) - Date.parse(at);
      if (!(duration > 0 && duration <= MAX_DURATION)) return;
      for (const key of keys) {
        const id = `${parcel}\n${key}`;
        const known = newest.get(id);
        if (known === undefined || duration < known.duration) newest.set(id, { key, duration });
      }
    };
    // Each parcel's places by time, so a courier-map update learns where the courier left from.
    const places = new Map<string, { readonly at: string; readonly location: string }[]>();
    for (const row of scans) {
      if (row.location_text !== null) {
        const list = places.get(row.parcel) ?? [];
        list.push({ at: row.at, location: row.location_text });
        places.set(row.parcel, list);
      }
      if (row.delivered_at === null || row.status === "delivered") continue;
      const step: Step = {
        kind: "tracking",
        at: row.at,
        text: row.raw_status,
        status: parseStatus(row.status),
        stopsAway: null,
        location: row.location_text,
        distanceKm: null,
      };
      add(row.parcel, keysFor(row.carrier, step), row.at, row.delivered_at);
    }
    const home = this.home();
    for (const row of live) {
      if (row.delivered_at === null) continue;
      const step: Step = {
        kind: "live",
        at: row.at,
        text: null,
        status: null,
        stopsAway: row.stops_away,
        location:
          (places.get(row.parcel) ?? []).findLast((scan) => scan.at <= row.at)?.location ?? null,
        distanceKm: fromHome(home, row.latitude, row.longitude),
      };
      add(row.parcel, keysFor(row.carrier, step), row.at, row.delivered_at);
    }
    const model = new Map<string, number[]>();
    for (const { key, duration } of newest.values()) {
      const list = model.get(key);
      if (list === undefined) model.set(key, [duration]);
      else list.push(duration);
    }
    for (const list of model.values()) list.sort((a, b) => a - b);
    return model;
  }
}
