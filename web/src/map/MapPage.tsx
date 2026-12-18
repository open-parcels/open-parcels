import { Link } from "@tanstack/react-router";
import { HomeMarker } from "./HomeMarker";
import { PackageOpen } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { ProviderName } from "../components/CarrierLogo";
import { Marker, Popup } from "react-leaflet";
import { useActiveParcels } from "../api/queries";
import type { Parcel } from "../api/types";
import { SplitContainer } from "../components/SplitContainer";
import { ErrorNotice, Spinner } from "../components/ui";
import { t } from "../i18n";
import { boundsAround, formatSpeed } from "../lib/geo";
import { STATUS_LABELS } from "../lib/format";
import { useHome } from "../settings/home";
import { ParcelCard } from "../parcels/ParcelCard";
import { getTransportMarkerIcon } from "./mapIcons";
import { CourierMarker } from "./CourierMarker";
import { pinFor, type Pin } from "./pins";
import { PopupMeta } from "./PopupMeta";
import { SharedMap } from "./SharedMap";

function PinMarker({ pin }: { readonly pin: Pin }): ReactNode {
  const popup = (
    <Popup>
      <div className="popup-content">
        <Link to="/parcels/$parcelId" params={{ parcelId: pin.parcel.id }}>
          {pin.parcel.display_name}
        </Link>
        <span className="muted">
          <ProviderName id={pin.parcel.carrier} />
        </span>
        <span>
          {pin.parcel.raw_status ?? STATUS_LABELS[pin.parcel.status]}
          {typeof pin.parcel.live?.stops_away === "number"
            ? pin.parcel.live.stops_more
              ? t.map.stopsMoreAway({ stops: pin.parcel.live.stops_away })
              : t.map.stopsAway({ stops: pin.parcel.live.stops_away })
            : null}
          {typeof pin.parcel.live?.speed_kmh === "number"
            ? t.map.speed({ speed: formatSpeed(pin.parcel.live.speed_kmh) })
            : null}
        </span>
        <PopupMeta at={pin.at} point={pin.point} homeKm={pin.parcel.location?.home_km ?? null} />
        {pin.approximate ? <span className="muted">{t.map.approximateTown}</span> : null}
      </div>
    </Popup>
  );
  if (pin.courier) {
    return (
      <CourierMarker position={pin.point} title={pin.parcel.display_name}>
        {popup}
      </CourierMarker>
    );
  }
  return (
    <Marker
      position={pin.point}
      icon={getTransportMarkerIcon(pin.parcel.transport)}
      title={pin.parcel.display_name}
      zIndexOffset={1000}
    >
      {popup}
    </Marker>
  );
}

function TransitList({ parcels }: { readonly parcels: readonly Parcel[] }): ReactNode {
  return (
    <section className="glass-panel panel" aria-labelledby="transit-title">
      <h2 id="transit-title">{t.map.inTransit}</h2>
      {parcels.length === 0 ? (
        <div className="empty-state">
          <PackageOpen size={32} aria-hidden="true" />
          <p>{t.map.noneInTransit}</p>
        </div>
      ) : (
        <ul className="parcel-list">
          {parcels.map((parcel) => (
            <li key={parcel.id}>
              <ParcelCard parcel={parcel} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function MapPage(): ReactNode {
  // Only the parcels on the way: the server leaves out delivered and archived ones.
  const parcels = useActiveParcels();
  const active = useMemo(() => parcels.data ?? [], [parcels.data]);
  const pins = useMemo(() => active.map(pinFor).filter((pin) => pin !== undefined), [active]);
  const { home } = useHome();
  const homePoint = home?.point;
  // With a home location, it sits in the middle and the view widens until every parcel fits.
  const bounds = useMemo(() => {
    const points = pins.map((pin) => pin.point);
    return homePoint === undefined ? points : boundsAround(homePoint, points);
  }, [pins, homePoint]);
  const couriers = pins.filter((pin) => pin.courier).length;

  return (
    <section aria-labelledby="map-title" className="stack">
      <h1 id="map-title" className="visually-hidden">
        {t.map.title}
      </h1>
      <p className="visually-hidden" role="status">
        {t.map.summary({ pins: pins.length, couriers })}
      </p>
      <ErrorNotice error={parcels.error} />
      {parcels.isPending ? (
        <Spinner />
      ) : (
        <div className="split-page">
          <SplitContainer
            leftDefaultSize={70}
            leftMinSize={40}
            rightDefaultSize={30}
            rightMinSize={20}
            leftPanel={
              <div className="glass-panel map-panel">
                <SharedMap
                  label={t.map.parcelsOnMap}
                  bounds={bounds}
                  // A courier is followed street by street; a scan only names a town.
                  fitMaxZoom={couriers > 0 ? 16 : 13}
                  {...(homePoint === undefined ? {} : { center: homePoint, zoom: 12 })}
                >
                  {homePoint === undefined ? null : (
                    <HomeMarker point={homePoint} label={home?.label} />
                  )}
                  {pins.map((pin) => (
                    <PinMarker key={pin.parcel.id} pin={pin} />
                  ))}
                </SharedMap>
              </div>
            }
            rightPanel={<TransitList parcels={active} />}
          />
        </div>
      )}
    </section>
  );
}
