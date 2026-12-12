import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { MapContainer, TileLayer, useMap } from "react-leaflet";
import { LayerControl } from "./LayerControl";
import { FullscreenButton } from "./FullscreenButton";
import { ZoomControl } from "./ZoomControl";
import { tileUrl, useMapStyle, type MapLayer } from "./layers";
import type { LatLng } from "./mapIcons";
import { useResolvedMode } from "../lib/theme";

/**
 * Tiles come through this server's own cache (`/tiles/<layer>/…`, see `layers.ts`): the tile
 * servers refuse browsers that strip the Referer, and the server identifies itself and caches as
 * their usage policies ask. Dark mode is a CSS filter on the tile pane (see `.map-dark`), left
 * off for satellite imagery, where inverted colours make no sense.
 */
/**
 * How far past a style's deepest tiles the map still zooms in, drawing those tiles larger: one
 * level (2x), like the app, where 4x left holes on tablets.
 */
const OVERZOOM = 1;

/**
 * Keeps the map sized to its container and fitted to the given points, until the user pans or
 * zooms: after that, new points (a courier moving) no longer pull the view back. The first fit is
 * at once; later points move the view smoothly.
 */
function MapResizer({
  bounds,
  maxZoom,
  recenter,
}: {
  readonly bounds: readonly LatLng[] | undefined;
  /** "Recenter on every update": new points refit the map even after the user moved it. */
  readonly recenter: boolean;
  readonly maxZoom: number;
}): ReactNode {
  const map = useMap();
  const userMoved = useRef(false);
  const recenterRef = useRef(recenter);
  useEffect(() => {
    recenterRef.current = recenter;
  }, [recenter]);
  useEffect(() => {
    const container = map.getContainer();
    const moved = (): void => {
      userMoved.current = true;
    };
    map.on("dragstart", moved);
    container.addEventListener("wheel", moved, { passive: true });
    container.addEventListener("dblclick", moved);
    return () => {
      map.off("dragstart", moved);
      container.removeEventListener("wheel", moved);
      container.removeEventListener("dblclick", moved);
    };
  }, [map]);
  // Callers often build a new array on every render; only a change in the points refits.
  const key = JSON.stringify(bounds ?? []);
  const fitted = useRef({ key, maxZoom });
  const fit = useCallback(
    (animate: boolean): void => {
      if (userMoved.current && !recenterRef.current) return;
      const points = JSON.parse(fitted.current.key) as LatLng[];
      const valid = points.filter(([lat, lng]) => !Number.isNaN(lat) && !Number.isNaN(lng));
      if (valid.length === 0) return;
      map.fitBounds(L.latLngBounds(valid), {
        padding: [50, 50],
        maxZoom: fitted.current.maxZoom,
        animate,
        duration: 1,
      });
    },
    [map],
  );
  useEffect(() => {
    if (fitted.current.key === key && fitted.current.maxZoom === maxZoom) return;
    const first = fitted.current.key === "[]";
    fitted.current = { key, maxZoom };
    fit(!first);
  }, [fit, key, maxZoom]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
      clearTimeout(timer);
      timer = setTimeout(() => {
        fit(false);
      }, 10);
    });
    const container = map.getContainer();
    observer.observe(container);
    fit(false);
    // The split panels settle their sizes after the first paint; fit again once they have.
    const settled = setTimeout(() => {
      map.invalidateSize();
      fit(false);
    }, 300);
    return () => {
      clearTimeout(timer);
      clearTimeout(settled);
      observer.disconnect();
    };
  }, [map, fit]);
  return (
    <ZoomControl
      onZoomed={() => {
        userMoved.current = true;
      }}
      onShowAll={() => {
        userMoved.current = false;
        fit(true);
      }}
    />
  );
}

/** MapContainer reads its options once: a style with other tiles changes how far it zooms. */
function MaxZoom({ zoom }: { readonly zoom: number }): null {
  const map = useMap();
  useEffect(() => {
    map.setMaxZoom(zoom);
  }, [map, zoom]);
  return null;
}

export function SharedMap(props: {
  readonly bounds?: readonly LatLng[];
  /** How far fitting the bounds may zoom in (13 by default). */
  readonly fitMaxZoom?: number;
  readonly center?: LatLng;
  readonly zoom?: number;
  readonly label: string;
  readonly children?: ReactNode;
  /** Fixed styles for a preview; no layer menu then. */
  readonly style?: { readonly base: MapLayer; readonly overlay: MapLayer | null };
}): ReactNode {
  const chosen = useMapStyle();
  // Follows a mode change at once, the device's included (OP-150).
  const mode = useResolvedMode();
  const base = props.style?.base ?? chosen.base;
  const overlay = props.style === undefined ? chosen.overlay : props.style.overlay;
  // Satellite imagery and styles that are dark already keep their own colours.
  const dark = mode === "dark" && !base.satellite && !base.dark;
  const frame = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={frame}
      className={dark ? "map-frame map-dark" : "map-frame"}
      role="region"
      aria-label={props.label}
    >
      <MapContainer
        center={props.center ?? [51, 10]}
        zoom={props.zoom ?? 5}
        // No further out than about one world wide; north and south stop at the tiles' edge.
        minZoom={2}
        maxBounds={[
          [-85, -540],
          [85, 540],
        ]}
        maxBoundsViscosity={1}
        maxZoom={base.max_zoom + OVERZOOM}
        scrollWheelZoom
        // Finer than whole levels, like the app; our own control replaces Leaflet's buttons.
        zoomControl={false}
        zoomSnap={0.25}
        zoomDelta={0.5}
        wheelPxPerZoomLevel={120}
        style={{ height: "100%", width: "100%", borderRadius: "12px", zIndex: 0 }}
      >
        <MaxZoom zoom={base.max_zoom + OVERZOOM} />
        <MapResizer
          bounds={props.bounds}
          maxZoom={props.fitMaxZoom ?? 13}
          recenter={props.style === undefined && chosen.recenter}
        />
        {/* Keyed by layer: react-leaflet does not swap a TileLayer's URL or attribution. */}
        <TileLayer
          key={base.id}
          attribution={base.attribution}
          url={tileUrl(base.id)}
          maxNativeZoom={base.max_zoom}
          maxZoom={base.max_zoom + OVERZOOM}
        />
        {overlay === null ? null : (
          <TileLayer
            key={`overlay-${overlay.id}`}
            attribution={overlay.attribution}
            url={tileUrl(overlay.id)}
            maxNativeZoom={overlay.max_zoom}
            // Past one level beyond its own tiles the overlay hides, rather than blowing labels up.
            maxZoom={overlay.max_zoom + OVERZOOM}
            zIndex={2}
          />
        )}
        {props.children}
      </MapContainer>
      {props.style === undefined ? (
        <LayerControl
          layers={chosen.layers}
          base={base}
          overlay={overlay}
          recenter={chosen.recenter}
          onChoose={chosen.choose}
        />
      ) : null}
      <FullscreenButton frame={frame} />
    </div>
  );
}
