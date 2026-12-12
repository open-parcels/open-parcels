import { MapPin } from "lucide-react";
import { HomeMarker } from "./HomeMarker";
import { useMemo, type ReactNode } from "react";
import { CircleMarker, Marker, Popup } from "react-leaflet";
import type { ParcelDetail } from "../api/types";
import { t } from "../i18n";
import { useTokenValue } from "../lib/theme";
import { useHome } from "../settings/home";
import { AnimatedRoute } from "./AnimatedRoute";
import { CourierMarker } from "./CourierMarker";
import {
  determineTransportMethod,
  generateCurvedPath,
  getTransportMarkerIcon,
  iconApproximate,
  iconIntermediate,
  iconSource,
  iconVan,
  type LatLng,
} from "./mapIcons";
import { homeState, journeyOf, journeyPath, type Stop } from "./journey";
import { PopupMeta } from "./PopupMeta";
import { SharedMap } from "./SharedMap";

/**
 * The parcel's way on the detail page, its whole journey: every placed scan and every place the
 * courier was at, joined by an animated line, then the live courier, then a fainter line for the
 * way still ahead to the home location (set on the Settings page).
 */
export default function LocationMap({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  const { home } = useHome();
  // Derived once per change of the parcel or home, so the animated lines are not removed and
  // redrawn on every refetch (OP-149).
  const route = useMemo(() => {
    const journey = journeyOf(parcel);
    const arrival = homeState(parcel);
    const delivered = arrival === "delivered";
    // Where the parcel is now comes from the server; a courier is one of its answers.
    const location = parcel.location;
    const courier: LatLng | null =
      location?.source === "courier" ? [location.latitude, location.longitude] : null;
    const now: Stop[] =
      courier === null
        ? []
        : [
            {
              point: courier,
              at: "",
              label: null,
              approximate: false,
              homeKm: location?.home_km ?? null,
              speedKmh: parcel.live?.speed_kmh ?? null,
            },
          ];
    const travelled = [...journey, ...now];
    const current = travelled.at(-1)?.point ?? null;
    const homePoint: LatLng | null = home === null ? null : [home.point[0], home.point[1]];
    return {
      scans: journey.filter((stop) => stop.label !== null),
      driven: journey.filter((stop) => stop.label === null),
      courier,
      // Without a live position, the van stays where the courier map saw it last. Once the parcel
      // is delivered, only the home's colour says so (owner).
      van: courier ?? (!delivered && journey.at(-1)?.label === null ? current : null),
      arrival,
      homePoint,
      current,
      reachedPath: travelled.length > 1 ? journeyPath(travelled) : null,
      // The way still ahead, to the home location, while the parcel is not delivered.
      aheadPath:
        !parcel.delivered && current !== null && homePoint !== null
          ? generateCurvedPath([current, homePoint])
          : null,
      bounds: [...travelled.map((stop) => stop.point), ...(homePoint === null ? [] : [homePoint])],
    };
  }, [parcel, home]);
  const {
    arrival,
    scans,
    driven,
    courier,
    van,
    homePoint,
    current,
    reachedPath,
    aheadPath,
    bounds,
  } = route;
  const live = parcel.live;
  const routeColor = useTokenValue("map-route-reached");

  if (current === null) {
    return (
      <div className="map-empty">
        <MapPin size={48} aria-hidden="true" />
        <h2>{t.map.unavailable}</h2>
        <p>{t.map.unavailableHint}</p>
      </div>
    );
  }

  const transport =
    courier === null ? getTransportMarkerIcon(determineTransportMethod(parcel.history)) : iconVan;

  return (
    <div className="route-map">
      <SharedMap label={t.map.parcelRoute} center={current} zoom={12} bounds={bounds}>
        {reachedPath === null ? null : (
          <AnimatedRoute positions={reachedPath} token="map-route-reached" />
        )}
        {aheadPath === null ? null : <AnimatedRoute positions={aheadPath} opacity={0.45} />}
        {driven.map((stop, index) => (
          <CircleMarker
            key={`${stop.at}-${String(index)}`}
            center={stop.point}
            radius={5}
            // An invisible 12 px ring around the dot takes clicks too, so the whole dot and a
            // little around it opens the popup.
            pathOptions={{
              color: routeColor,
              fillColor: routeColor,
              fillOpacity: 0.8,
              opacity: 0,
              weight: 12,
            }}
          >
            <Popup>
              <div className="popup-content">
                <strong>{t.map.courier}</strong>
                <PopupMeta
                  at={stop.at}
                  point={stop.point}
                  homeKm={stop.homeKm}
                  speedKmh={stop.speedKmh}
                />
              </div>
            </Popup>
          </CircleMarker>
        ))}
        {scans.map((stop, index) => {
          const last = stop.point === current && courier === null && arrival !== "delivered";
          return (
            <Marker
              key={`${stop.at}-${String(index)}`}
              position={stop.point}
              icon={
                last
                  ? transport
                  : index === 0
                    ? iconSource
                    : stop.approximate
                      ? iconApproximate
                      : iconIntermediate
              }
              zIndexOffset={last ? 1000 : 0}
            >
              <Popup>
                <div className="popup-content">
                  <strong>{stop.label}</strong>
                  <PopupMeta
                    at={stop.at}
                    point={stop.point}
                    homeKm={stop.homeKm}
                    speedKmh={stop.speedKmh}
                  />
                  {stop.approximate ? (
                    <span className="muted">{t.map.approximatePlace}</span>
                  ) : null}
                </div>
              </Popup>
            </Marker>
          );
        })}
        {van === null ? null : (
          <CourierMarker position={van}>
            <Popup>
              <div className="popup-content">
                <strong>{t.map.courier}</strong>
                <PopupMeta
                  at={live?.position_at ?? driven.at(-1)?.at}
                  point={van}
                  homeKm={parcel.location?.source === "courier" ? parcel.location.home_km : null}
                  speedKmh={live?.speed_kmh ?? null}
                />
              </div>
            </Popup>
          </CourierMarker>
        )}
        {homePoint === null ? null : (
          <HomeMarker point={homePoint} label={home?.label} state={arrival} />
        )}
      </SharedMap>
    </div>
  );
}
