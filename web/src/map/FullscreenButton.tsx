import { Maximize, Minimize } from "lucide-react";
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { t } from "../i18n";

/** Shows the map on the whole screen and back, like the app's fullscreen button. */
export function FullscreenButton({
  frame,
}: {
  readonly frame: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const update = (): void => {
      setFull(document.fullscreenElement !== null && document.fullscreenElement === frame.current);
    };
    document.addEventListener("fullscreenchange", update);
    return () => {
      document.removeEventListener("fullscreenchange", update);
    };
  }, [frame]);
  // Browsers without the Fullscreen API (iPhone Safari) get no button.
  if (typeof document.documentElement.requestFullscreen !== "function") return null;
  const label = full ? t.map.exitFullscreen : t.map.fullscreen;
  return (
    <button
      type="button"
      className="map-layer-button map-fullscreen-button"
      aria-label={label}
      title={label}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      onClick={() => {
        if (full) {
          void document.exitFullscreen();
        } else {
          void frame.current?.requestFullscreen();
        }
      }}
    >
      {full ? <Minimize size={18} aria-hidden="true" /> : <Maximize size={18} aria-hidden="true" />}
    </button>
  );
}
