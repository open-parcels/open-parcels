import { distanceKm } from "./route-choice.js";

/** A place at a time: a courier position or a scan with coordinates. */
export interface TimedPoint {
  readonly at: string;
  readonly latitude: number;
  readonly longitude: number;
}

/**
 * The courier's speed is measured over about the last two minutes (four positions at the usual
 * 30 s), so one GPS jump does not show as 300 km/h.
 */
const SPEED_WINDOW_MS = 120_000;
/** Too short a span says nothing; positions come every 30 s. */
const SPEED_MIN_SPAN_MS = 20_000;
/** A courier position this old is no speed "now". */
const SPEED_MAX_AGE_MS = 5 * 60_000;
/** Faster than this is a GPS error, not a van. */
const SPEED_MAX_KMH = 200;
/** A trip shorter than this, or quicker, has no average worth showing. */
const TRIP_MIN_KM = 1;
const TRIP_MIN_MS = 10 * 60_000;
/** A scan closer than this to the one before is the same place, not a leg. */
const LEG_MIN_KM = 1;

const time = (point: TimedPoint): number => Date.parse(point.at);

/** Kilometres along the points, in their order, as straight lines. */
function pathKm(points: readonly TimedPoint[]): number {
  let km = 0;
  for (const [index, point] of points.slice(1).entries()) {
    const previous = points[index];
    if (previous !== undefined) km += distanceKm(previous, point);
  }
  return km;
}

/**
 * The courier's speed now in km/h, rounded, from the positions of the last two minutes (oldest
 * first); null without two positions far enough apart in time, or when the newest is stale.
 */
export function courierSpeedKmh(track: readonly TimedPoint[], nowMs: number): number | null {
  const last = track.at(-1);
  if (last === undefined || nowMs - time(last) > SPEED_MAX_AGE_MS) return null;
  const recent = track.filter((point) => time(last) - time(point) <= SPEED_WINDOW_MS);
  const first = recent[0];
  if (first === undefined) return null;
  const spanMs = time(last) - time(first);
  if (spanMs < SPEED_MIN_SPAN_MS) return null;
  const kmh = pathKm(recent) / (spanMs / 3_600_000);
  return kmh > SPEED_MAX_KMH ? null : Math.round(kmh);
}

/** The whole way so far: straight-line kilometres, hours from first to last place, the average. */
export interface Trip {
  readonly distance_km: number;
  readonly hours: number;
  readonly speed_kmh: number;
}

/** The trip along the places (oldest first), or null when it is too short to say anything. */
export function tripOf(points: readonly TimedPoint[]): Trip | null {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) return null;
  const ms = time(last) - time(first);
  const km = pathKm(points);
  if (km < TRIP_MIN_KM || ms < TRIP_MIN_MS) return null;
  const hours = ms / 3_600_000;
  return {
    distance_km: Math.round(km * 10) / 10,
    hours: Math.round(hours * 100) / 100,
    speed_kmh: Math.round(km / hours),
  };
}

/** How far each point is from the one before (null for the first, or under a kilometre). */
export function legsKm(points: readonly TimedPoint[]): (number | null)[] {
  return points.map((point, index) => {
    const previous = index === 0 ? undefined : points[index - 1];
    if (previous === undefined) return null;
    const km = distanceKm(previous, point);
    return km < LEG_MIN_KM ? null : Math.round(km * 10) / 10;
  });
}

/** Shorter than this between two places, a speed is noise (two fixes of the same stop). */
const LEG_MIN_MS = 10_000;

/**
 * Each place's speed in km/h from the place before it (straight line over the time between),
 * rounded; null for the first, a gap under ten seconds, or faster than [maxKmh] (a GPS jump; a
 * plane between two scans is allowed for with a higher limit).
 */
export function legSpeeds(points: readonly TimedPoint[], maxKmh: number): (number | null)[] {
  return points.map((point, index) => {
    const previous = index === 0 ? undefined : points[index - 1];
    if (previous === undefined) return null;
    const ms = time(point) - time(previous);
    if (ms < LEG_MIN_MS) return null;
    const kmh = distanceKm(previous, point) / (ms / 3_600_000);
    return kmh > maxKmh ? null : Math.round(kmh);
  });
}
