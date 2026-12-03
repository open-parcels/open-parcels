import type { Parcel } from "../api/types";
import type { LatLng } from "./mapIcons";

export interface Pin {
  readonly parcel: Parcel;
  readonly point: LatLng;
  readonly courier: boolean;
  readonly at: string | null;
  /** The place was looked up from a scan's place name: only the town's centre. */
  readonly approximate: boolean;
}

/**
 * Where to put a parcel on the map: the server's `location` (the live courier, else the newest
 * placed scan). Where it was before is the parcel page's map's to show (owner).
 */
export function pinFor(parcel: Parcel): Pin | undefined {
  const location = parcel.location;
  if (location === null) return undefined;
  const courier = location.source === "courier";
  return {
    parcel,
    point: [location.latitude, location.longitude],
    courier,
    at: location.at,
    approximate: location.precision === "area",
  };
}
