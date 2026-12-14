import type L from "leaflet";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useMemo, useState, type ReactNode, type SyntheticEvent } from "react";
import { Marker, useMapEvents } from "react-leaflet";
import { ErrorNotice, ReadOnlyHint, Spinner, errorMessage } from "../components/ui";
import { t } from "../i18n";
import { formatLatLng, parseLatLng, type LatLngTuple } from "../lib/geo";
import { HOME_ICONS } from "../map/mapIcons";
import { SharedMap } from "../map/SharedMap";
import {
  searchPlaces,
  useClearHome,
  useHome,
  useLookupServices,
  useParcelLabel,
  useSaveHome,
  useSaveLookupOrder,
  useSaveParcelLabel,
  type Home,
  type ParcelLabelMode,
} from "./home";
import { useIsAdmin } from "../auth/session";
import { ServerSettingsCards } from "./ServerSettings";
import { TailscaleCard } from "./TailscaleCard";

interface Place {
  readonly label: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly postcode: string | null;
  readonly country: string | null;
}

/** Home from a found place: its point, name, postcode and country. */
function homeOf(found: Place): Home {
  return {
    point: [found.latitude, found.longitude],
    label: found.label,
    postcode: found.postcode,
    country: found.country,
  };
}

/**
 * Home's postcode and country, filled by the address search and editable: carriers that look
 * parcels up by the recipient's postcode use them when their connection has none.
 */
function PostcodeRow({ home }: { readonly home: Home }): ReactNode {
  const save = useSaveHome();
  const [postcode, setPostcode] = useState(home.postcode ?? "");
  const [country, setCountry] = useState(home.country ?? "");
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    const code = postcode.trim();
    const land = country.trim().toUpperCase();
    save.mutate({
      ...home,
      postcode: code === "" ? null : code,
      country: land === "" ? null : land,
    });
  };
  return (
    <form className="search-row postcode-row" onSubmit={submit}>
      <label>
        {t.settings.home.postcode}
        <input
          value={postcode}
          maxLength={12}
          autoComplete="postal-code"
          onChange={(e) => {
            setPostcode(e.target.value);
          }}
        />
      </label>
      <label>
        {t.settings.home.country}
        <input
          value={country}
          maxLength={2}
          pattern="[A-Za-z]{2}"
          autoComplete="country"
          onChange={(e) => {
            setCountry(e.target.value);
          }}
        />
      </label>
      <button type="submit" className="button" disabled={save.isPending}>
        {t.settings.home.savePostcode}
      </button>
      <p className="muted">{t.settings.home.postcodeHelp}</p>
      <ErrorNotice error={save.error} />
    </form>
  );
}

/** Clicking the map moves the home there. */
function ClickToPlace({ onPlace }: { readonly onPlace: (point: LatLngTuple) => void }): null {
  useMapEvents({
    click: (event) => {
      onPlace([event.latlng.lat, event.latlng.lng]);
    },
  });
  return null;
}

function HomeSection(): ReactNode {
  const admin = useIsAdmin();
  const { home, loading } = useHome();
  const save = useSaveHome();
  const clear = useClearHome();
  const [text, setText] = useState<string | null>(null);
  const [places, setPlaces] = useState<readonly Place[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const shown = text ?? (home === null ? "" : (home.label ?? formatLatLng(home.point)));
  const point = home?.point ?? null;
  const bounds = useMemo(() => (point === null ? undefined : [point]), [point]);

  // A point picked on the map or typed as coordinates names no address: the postcode stays.
  const kept = { postcode: home?.postcode ?? null, country: home?.country ?? null };

  const place = (next: Home): void => {
    setPlaces(null);
    setText(null);
    save.mutate(next);
  };

  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    const value = shown.trim();
    if (value.length === 0) return;
    const coordinates = parseLatLng(value);
    if (coordinates !== null) {
      place({ ...kept, point: coordinates, label: null });
      return;
    }
    setSearching(true);
    setSearchError(null);
    searchPlaces(value)
      .then((found) => {
        if (found.length === 1 && found[0] !== undefined) {
          place(homeOf(found[0]));
        } else {
          setPlaces(found);
        }
      })
      .catch((error: unknown) => {
        setSearchError(errorMessage(error));
      })
      .finally(() => {
        setSearching(false);
      });
  };

  if (loading) return <Spinner />;
  return (
    <section className="card stack" aria-labelledby="home-title">
      <h2 id="home-title">{t.settings.home.title}</h2>
      <p className="muted">
        {t.settings.home.intro}
        {admin ? t.settings.home.introAdmin : null}
      </p>
      {admin ? null : <ReadOnlyHint />}
      {admin ? (
        <form className="search-row" onSubmit={submit}>
          <div className="input-with-clear">
            <input
              aria-label={t.settings.home.inputLabel}
              value={shown}
              placeholder={t.settings.home.placeholder}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setText(e.target.value);
                setPlaces(null);
              }}
            />
            {shown.length > 0 ? (
              <button
                type="button"
                className="clear-button"
                aria-label={t.settings.home.clear}
                onClick={() => {
                  setText("");
                  setPlaces(null);
                  setSearchError(null);
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <button type="submit" className="button primary" disabled={searching || save.isPending}>
            <Search size={16} aria-hidden="true" />{" "}
            {searching ? t.settings.home.searching : t.settings.home.find}
          </button>
        </form>
      ) : null}
      {admin ? (
        // Nominatim's usage policy asks for the ODbL credit wherever its results are shown; the
        // search runs only when the form is submitted, never while typing.
        <p className="muted">
          {t.settings.home.attribution}{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer noopener"
          >
            {t.settings.home.osmContributors}
          </a>
          {t.settings.home.license}
        </p>
      ) : null}
      {/* Announced and styled like every other error (OP-157). */}
      {searchError === null ? null : (
        <p role="alert" className="notice notice-error">
          {searchError}
        </p>
      )}
      {places === null ? null : places.length === 0 ? (
        <p className="muted">{t.settings.home.nothingFound}</p>
      ) : (
        <ul className="place-results" aria-label={t.settings.home.placesFound}>
          {places.map((found) => (
            <li key={`${String(found.latitude)},${String(found.longitude)}`}>
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  place(homeOf(found));
                }}
              >
                {found.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="settings-map">
        <SharedMap
          label={t.settings.home.title}
          {...(point === null ? {} : { center: point, zoom: 16 })}
          {...(bounds === undefined ? {} : { bounds, fitMaxZoom: 17 })}
        >
          {admin ? (
            <ClickToPlace
              onPlace={(clicked) => {
                place({ ...kept, point: clicked, label: null });
              }}
            />
          ) : null}
          {point === null ? null : (
            <Marker
              position={[point[0], point[1]]}
              icon={HOME_ICONS.waiting}
              draggable={admin}
              eventHandlers={{
                dragend: (event) => {
                  const { lat, lng } = (event.target as L.Marker).getLatLng();
                  place({ ...kept, point: [lat, lng], label: null });
                },
              }}
            />
          )}
        </SharedMap>
      </div>
      <p className="muted" role="status" aria-live="polite">
        {save.isPending
          ? t.settings.home.saving
          : point === null
            ? t.settings.home.notSet
            : t.settings.home.saved({ where: formatLatLng(point) })}
      </p>
      <ErrorNotice error={save.error ?? clear.error} />
      {home === null || !admin ? null : (
        <PostcodeRow key={`${home.postcode ?? ""}|${home.country ?? ""}`} home={home} />
      )}
      {home === null || !admin ? null : (
        <div className="actions">
          <button
            type="button"
            className="button danger"
            disabled={clear.isPending}
            onClick={() => {
              setText(null);
              clear.mutate();
            }}
          >
            {t.settings.home.remove}
          </button>
        </div>
      )}
    </section>
  );
}

function LabelSection(): ReactNode {
  const admin = useIsAdmin();
  const mode = useParcelLabel();
  const save = useSaveParcelLabel();
  return (
    <section className="card stack" aria-labelledby="label-title">
      <h2 id="label-title">{t.settings.label.title}</h2>
      <p className="muted">{t.settings.label.intro}</p>
      <label className="field">
        <span>{t.settings.label.nameBy}</span>
        <select
          value={save.isPending ? save.variables : mode}
          disabled={save.isPending || !admin}
          title={admin ? undefined : t.settings.label.adminOnly}
          onChange={(e) => {
            save.mutate(e.target.value as ParcelLabelMode);
          }}
        >
          <option value="tracking_number">{t.settings.label.trackingNumber}</option>
          <option value="items">{t.settings.label.items}</option>
        </select>
      </label>
      <ErrorNotice error={save.error} />
    </section>
  );
}

/** The order of lookup services: the first one's answer counts most (`lookup_order`). */
function LookupSection(): ReactNode {
  const admin = useIsAdmin();
  const services = useLookupServices();
  const save = useSaveLookupOrder();
  const shown = save.isPending
    ? save.variables.flatMap((id) => services.filter((service) => service.id === id))
    : services;
  const move = (index: number, by: -1 | 1) => {
    const ids = shown.map((service) => service.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) return;
    ids.splice(index + by, 0, moved);
    save.mutate(ids);
  };
  return (
    <section className="card stack" aria-labelledby="lookups-title">
      <h2 id="lookups-title">{t.settings.lookups.title}</h2>
      <p className="muted">{t.settings.lookups.intro}</p>
      {shown.length === 0 ? (
        <p className="muted">{t.settings.lookups.none}</p>
      ) : (
        <ol className="lookup-order">
          {shown.map((service, index) => (
            <li key={service.id}>
              <span>{service.name}</span>
              <span className="lookup-order-moves">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t.settings.lookups.up({ name: service.name })}
                  title={admin ? undefined : t.settings.lookups.adminOnly}
                  disabled={!admin || save.isPending || index === 0}
                  onClick={() => {
                    move(index, -1);
                  }}
                >
                  <ChevronUp aria-hidden size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t.settings.lookups.down({ name: service.name })}
                  title={admin ? undefined : t.settings.lookups.adminOnly}
                  disabled={!admin || save.isPending || index === shown.length - 1}
                  onClick={() => {
                    move(index, 1);
                  }}
                >
                  <ChevronDown aria-hidden size={16} />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <ErrorNotice error={save.error} />
    </section>
  );
}

export function SettingsPage(): ReactNode {
  const admin = useIsAdmin();
  return (
    <section id="settings" aria-labelledby="settings-title" className="stack">
      <div className="page-header">
        <h2 id="settings-title">{t.settings.title}</h2>
      </div>
      <div className="card-grid">
        <HomeSection />
        <LabelSection />
        <LookupSection />
        {admin ? (
          <>
            <ServerSettingsCards />
            <TailscaleCard />
          </>
        ) : (
          <section className="card stack">
            <h2>{t.settings.serverSettings}</h2>
            <ReadOnlyHint>{t.settings.serverSettingsAdminOnly}</ReadOnlyHint>
          </section>
        )}
      </div>
    </section>
  );
}
