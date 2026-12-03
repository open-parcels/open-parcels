import { useEffect, useRef, useState, type ReactNode } from "react";
import { Marker } from "react-leaflet";
import { iconVan, type LatLng } from "./mapIcons";

const GLIDE_MS = 1500;

/** `target`, reached from the last place in a short glide; at once for reduced motion. */
function useGlide([latitude, longitude]: LatLng): LatLng {
  const [shown, setShown] = useState<LatLng>([latitude, longitude]);
  const last = useRef<LatLng>([latitude, longitude]);
  useEffect(() => {
    const from = last.current;
    if (from[0] === latitude && from[1] === longitude) return undefined;
    const still =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const started = performance.now();
    let frame = 0;
    const step = (now: number): void => {
      const part = still ? 1 : Math.min(1, Math.max(0, (now - started) / GLIDE_MS));
      const eased = part * part * (3 - 2 * part);
      const place: LatLng = [
        from[0] + (latitude - from[0]) * eased,
        from[1] + (longitude - from[1]) * eased,
      ];
      last.current = place;
      setShown(place);
      if (part < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [latitude, longitude]);
  return shown;
}

/** The courier's van, gliding to each new position. */
export function CourierMarker(props: {
  readonly position: LatLng;
  readonly title?: string;
  readonly children: ReactNode;
}): ReactNode {
  const position = useGlide(props.position);
  return (
    <Marker
      position={position}
      icon={iconVan}
      zIndexOffset={1000}
      {...(props.title === undefined ? {} : { title: props.title })}
    >
      {props.children}
    </Marker>
  );
}
