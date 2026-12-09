import { ShoppingBag } from "lucide-react";
import { useState, type ReactNode } from "react";
import { apiUrl } from "../api/fetcher";
import { CarrierLogo } from "./CarrierLogo";

interface PicturedItem {
  readonly image_url: string | null;
}

function hasPictures(items: readonly PicturedItem[]): boolean {
  return items.some((item) => item.image_url !== null);
}

/**
 * Whether the picture at `src` has loaded: until then it carries `picture-loading`, a neutral
 * placeholder instead of an empty square. A new `src` starts over.
 */
export function usePictureLoad(src: string): {
  readonly loadingClass: string;
  readonly onLoad: () => void;
} {
  const [loaded, setLoaded] = useState<string | null>(null);
  return {
    loadingClass: loaded === src ? "" : "picture-loading",
    onLoad: () => {
      setLoaded(src);
    },
  };
}

/**
 * The server's picture made from item pictures (`/api/v1/{parcels,orders}/:id/picture`: one alone,
 * two side by side, three as two on top and one across the bottom, …); `fallback` while there is
 * none or it does not load.
 */
function Picture(props: {
  readonly path: string | null;
  readonly size: number;
  readonly fallback: ReactNode;
}): ReactNode {
  const [failed, setFailed] = useState<string | null>(null);
  const load = usePictureLoad(props.path ?? "");
  if (props.path === null || failed === props.path) return props.fallback;
  const path = props.path;
  // Decoration: the name is always written out next to it.
  return (
    <img
      className={`entity-picture ${load.loadingClass}`.trim()}
      src={apiUrl(path)}
      onLoad={load.onLoad}
      alt=""
      width={props.size}
      height={props.size}
      loading="lazy"
      onError={() => {
        setFailed(path);
      }}
    />
  );
}

/**
 * A parcel's picture: its items' pictures as one, else the carrier's logo or monogram. Only the
 * items in this parcel count (a parcel of socks shows the socks).
 */
export function ParcelPicture(props: {
  readonly parcel: {
    readonly id: string;
    readonly carrier: string;
    readonly items: readonly PicturedItem[];
  };
  readonly size?: number;
}): ReactNode {
  const size = props.size ?? 40;
  const { parcel } = props;
  return (
    <Picture
      path={hasPictures(parcel.items) ? `api/v1/parcels/${parcel.id}/picture` : null}
      size={size}
      fallback={<CarrierLogo carrier={parcel.carrier} size={size} />}
    />
  );
}

/** An order's picture: all its items' pictures as one, else a shopping bag. */
export function OrderPicture(props: {
  readonly order: { readonly id: string; readonly items: readonly PicturedItem[] };
  readonly size?: number;
}): ReactNode {
  const size = props.size ?? 40;
  const { order } = props;
  return (
    <Picture
      path={hasPictures(order.items) ? `api/v1/orders/${order.id}/picture` : null}
      size={size}
      fallback={
        <span className="entity-picture-icon" style={{ width: size, height: size }}>
          <ShoppingBag size={Math.round(size / 2)} aria-hidden="true" />
        </span>
      }
    />
  );
}
