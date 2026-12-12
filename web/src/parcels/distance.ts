import type { Parcel } from "../api/types";

/**
 * Kilometres still to go to the home location, from where the server says the parcel is now
 * (`location`: the live courier, else its newest placed scan). Null when delivered, without a
 * home or without a place.
 */
export function kmToHome(parcel: Parcel): number | null {
  // The server works the distance out (`home_km`), so the browser need not.
  if (parcel.delivered) return null;
  return parcel.location?.home_km ?? null;
}
