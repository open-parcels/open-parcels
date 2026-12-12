import { Home, Minus, Plus, ZoomIn } from "lucide-react";
import L from "leaflet";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useMap } from "react-leaflet";
import { t } from "../i18n";

/** One step of the zoom buttons: half a level, finer than the tile levels. */
const ZOOM_STEP = 0.5;

/**
 * The map's zoom, like the app's: a magnifier that opens a slider with + and − in half steps,
 * and a button that shows everything again. Replaces Leaflet's whole-level buttons.
 */
export function ZoomControl({
  onZoomed,
  onShowAll,
}: {
  /** The user zoomed with the control: fitting to new points stops, as after a pan. */
  readonly onZoomed: () => void;
  readonly onShowAll: () => void;
}): ReactNode {
  const map = useMap();
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(() => map.getZoom());
  const sliderId = useId();
  const root = useRef<HTMLDivElement>(null);
  // Inside the map, Leaflet hears a press before React does: stop it at the element itself, or
  // dragging the slider would also pan the map.
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    L.DomEvent.disableClickPropagation(element);
    L.DomEvent.disableScrollPropagation(element);
  }, []);
  useEffect(() => {
    const update = (): void => {
      setZoom(map.getZoom());
    };
    map.on("zoom", update);
    return () => {
      map.off("zoom", update);
    };
  }, [map]);
  const min = map.getMinZoom();
  const max = map.getMaxZoom();
  const zoomBy = (delta: number): void => {
    onZoomed();
    map.setZoom(Math.min(max, Math.max(min, map.getZoom() + delta)));
  };
  return (
    <div ref={root} className="map-zoom-control">
      <button
        type="button"
        className="map-layer-button"
        aria-label={t.map.zoom}
        title={t.map.zoom}
        aria-expanded={open}
        aria-controls={sliderId}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <ZoomIn size={18} aria-hidden="true" />
      </button>
      {/* Rendered only while open: the panel's display rule would override `hidden`. */}
      {open ? (
        <div id={sliderId} className="map-zoom-panel">
          <button
            type="button"
            className="map-zoom-step"
            aria-label={t.map.zoomIn}
            title={t.map.zoomIn}
            disabled={zoom >= max}
            onClick={() => {
              zoomBy(ZOOM_STEP);
            }}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
          <input
            type="range"
            className="map-zoom-slider"
            aria-label={t.map.zoom}
            min={min}
            max={max}
            step={0.05}
            value={zoom}
            onChange={(event) => {
              onZoomed();
              map.setZoom(Number(event.target.value), { animate: false });
            }}
          />
          <button
            type="button"
            className="map-zoom-step"
            aria-label={t.map.zoomOut}
            title={t.map.zoomOut}
            disabled={zoom <= min}
            onClick={() => {
              zoomBy(-ZOOM_STEP);
            }}
          >
            <Minus size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <button
        type="button"
        className="map-layer-button"
        aria-label={t.map.showAll}
        title={t.map.showAll}
        onClick={onShowAll}
      >
        <Home size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
