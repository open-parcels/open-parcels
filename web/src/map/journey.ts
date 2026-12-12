import type { ParcelDetail } from "../api/types";
import { generateCurvedPath, type HomeState, type LatLng } from "./mapIcons";

export interface Stop {
  readonly point: LatLng;
  readonly at: string;
  /** The scan's place; null for a place the courier map reported. */
  readonly label: string | null;
  /** Placed from the scan's place name by the server, not by the carrier. */
  readonly approximate: boolean;
  /** How far from home, as the server worked it out; null without a home. */
  readonly homeKm: number | null;
  /** km/h from the place before, as the server worked it out; null when unknown. */
  readonly speedKmh: number | null;
}

const FAILED: ReadonlySet<ParcelDetail["status"]> = new Set([
  "at_pickup_point",
  "returning",
  "problem",
]);

/** How the delivery to the home went; a parcel sent from there leaves it as it is. */
export function homeState(parcel: ParcelDetail): HomeState {
  if (parcel.direction !== "receiving") return "waiting";
  if (parcel.delivered) return "delivered";
  return parcel.pickup || FAILED.has(parcel.status) ? "failed" : "waiting";
}

const samePlace = (a: LatLng, b: LatLng): boolean => a[0] === b[0] && a[1] === b[1];

/**
 * Everywhere the parcel has been, oldest first, without repeats of the same place: the scans with
 * coordinates (the carrier's, or approximate ones the server looked up from the place name) and
 * every place the courier map reported.
 */
export function journeyOf(parcel: ParcelDetail): Stop[] {
  const all: Stop[] = parcel.courier_track.map((position) => ({
    point: [position.latitude, position.longitude],
    at: position.at,
    label: null,
    approximate: false,
    homeKm: position.home_km,
    speedKmh: position.speed_kmh,
  }));
  const tour = parcel.courier_track[0]?.at;
  for (const entry of parcel.history) {
    if (entry.latitude === null || entry.longitude === null) continue;
    // Once the courier's own places are known, "Delivered, Mainz" is not the middle of Mainz.
    if (entry.approximate && tour !== undefined && Date.parse(entry.timestamp) > Date.parse(tour)) {
      continue;
    }
    all.push({
      point: [entry.latitude, entry.longitude],
      at: entry.timestamp,
      label: entry.location ?? entry.raw_status,
      approximate: entry.approximate,
      homeKm: entry.home_km ?? null,
      speedKmh: entry.speed_kmh ?? null,
    });
  }
  all.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const stops: Stop[] = [];
  for (const stop of all) {
    const previous = stops.at(-1);
    if (previous === undefined || !samePlace(previous.point, stop.point)) stops.push(stop);
  }
  return stops;
}

/** The way through the stops: curved between scans, straight along the courier's own positions. */
export function journeyPath(stops: readonly Stop[]): LatLng[] {
  const path: LatLng[] = stops.slice(0, 1).map((stop) => stop.point);
  for (const [index, stop] of stops.slice(1).entries()) {
    const previous = stops[index];
    if (previous === undefined) continue;
    const driven = previous.label === null && stop.label === null;
    path.push(
      ...(driven ? [stop.point] : generateCurvedPath([previous.point, stop.point]).slice(1)),
    );
  }
  return path;
}
