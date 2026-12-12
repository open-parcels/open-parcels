import { Time } from "../components/Time";
import type { ReactNode } from "react";
import { t } from "../i18n";
import { distanceKm, formatDistance, formatSpeed } from "../lib/geo";
import { useHome } from "../settings/home";
import type { LatLng } from "./mapIcons";

/** The place on OpenStreetMap, with a marker, in a new tab. */
function mapLink(point: LatLng): string {
  const [lat, lng] = point.map((value) => value.toFixed(5));
  return `https://www.openstreetmap.org/?mlat=${lat ?? ""}&mlon=${lng ?? ""}#map=14/${lat ?? ""}/${lng ?? ""}`;
}

/**
 * The muted line under a map popup: when, then how far from home with a link to the place
 * ("2 minutes ago · 546 km away"). Without a home location only the link to the place shows.
 */
export function PopupMeta(props: {
  readonly at: string | null | undefined;
  readonly point: LatLng;
  /** From the server when it sent one (`home_km`); else worked out here. */
  readonly homeKm?: number | null;
  /** The courier's speed, km/h, when known. */
  readonly speedKmh?: number | null;
}): ReactNode {
  const { home } = useHome();
  const km =
    props.homeKm ??
    (home === null ? null : distanceKm([home.point[0], home.point[1]], props.point));
  const label = km === null ? t.map.openMap : t.map.away({ distance: formatDistance(km) });
  return (
    <span className="muted">
      <Time at={props.at} /> ·{" "}
      {props.speedKmh === undefined || props.speedKmh === null ? null : (
        <>{formatSpeed(props.speedKmh)} · </>
      )}
      <a href={mapLink(props.point)} target="_blank" rel="noreferrer noopener">
        {label}
      </a>
    </span>
  );
}
