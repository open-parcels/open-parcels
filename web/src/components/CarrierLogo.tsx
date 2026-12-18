/**
 * A carrier's tile: the provider's logo when its manifest names one (the carrier list gives its URL),
 * otherwise a monogram in the carrier's brand colour or a stable colour from its id.
 */
import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { apiUrl } from "../api/fetcher";
import { useCarriers } from "../api/queries";

/**
 * A monogram's colours: the carrier's brand colours from its manifest (the carrier list carries
 * them, AU-2-18), the same in every theme; otherwise a colour from the id with the theme's
 * `--monogram-text`.
 */
function colours(
  id: string,
  brand: readonly string[] | null | undefined,
): readonly [string, string] {
  const [background, text] = brand ?? [];
  if (background !== undefined && text !== undefined) {
    return [background, text];
  }
  let hash = 0;
  for (const char of id) {
    hash = (hash * 31 + char.charCodeAt(0)) % 360;
  }
  return [`hsl(${hash} 55% 42%)`, "var(--monogram-text)"];
}

function initials(name: string): string {
  const words = name.split(/[\s_-]+/).filter((word) => word !== "");
  const text = words.length > 1 ? words.map((word) => word.charAt(0)).join("") : name;
  return text.slice(0, 3);
}

/**
 * A provider's display name from its manifest ("Amazon" for `amazon`), for carrier ids and shop
 * keys; a key no installed provider has is shown as it is.
 */
export function useProviderName(id: string): string {
  return useProviderNames()(id);
}

/** `useProviderName` for many ids at once: a function from id to display name. */
export function useProviderNames(): (id: string) => string {
  const list = useCarriers().data;
  return useCallback(
    (id: string) => list?.find((carrier) => carrier.id === id)?.name ?? id,
    [list],
  );
}

/** A carrier id or shop key, written out as its provider's display name. */
export function ProviderName({ id }: { readonly id: string }): ReactNode {
  return useProviderName(id);
}

/** Whether a logo is so light that it would vanish on white: the mean of its visible pixels. */
function isLight(image: HTMLImageElement): boolean {
  const canvas = document.createElement("canvas");
  const size = 24;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context === null) return false;
  context.drawImage(image, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  let light = 0;
  let weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0;
    light +=
      alpha * (0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0));
    weight += alpha;
  }
  // An opaque picture brings its own background.
  return weight > 0 && weight < 255 * size * size * 0.95 && light / weight > 205;
}

/** Logo addresses that failed once on this page load: no tile asks for them again (AU-2-19). */
const failedLogos = new Set<string>();

/** A carrier's tile from what the carrier list says: its logo, or else a monogram. */
export function LogoTile(props: {
  readonly carrier: string;
  readonly name: string;
  readonly logo: string | null;
  readonly size?: number;
}): ReactNode {
  const size = props.size ?? 40;
  const carriers = useCarriers();
  // A logo is fetched from the carrier's own address; one that cannot be had shows the monogram.
  const [failed, setFailed] = useState<string | null>(null);
  if (props.logo !== null && failed !== props.logo && !failedLogos.has(props.logo)) {
    const logo = props.logo;
    // Decoration: the carrier name is always written out next to it.
    return (
      <img
        className="carrier-logo carrier-logo-image"
        src={apiUrl(props.logo)}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        onLoad={(event) => {
          event.currentTarget.classList.toggle("logo-light", isLight(event.currentTarget));
        }}
        onError={() => {
          failedLogos.add(logo);
          setFailed(logo);
        }}
      />
    );
  }
  const brand = carriers.data?.find((entry) => entry.id === props.carrier)?.brand_colors;
  const [background, color] = colours(props.carrier, brand);
  const style: CSSProperties = {
    width: size,
    height: size,
    background,
    color,
    fontSize: Math.round(size * 0.3),
  };
  return (
    // The initials come from CSS (`attr(data-initials)`): the tile is decoration, and the carrier
    // name is always written out next to it.
    <span
      className="carrier-logo"
      style={style}
      aria-hidden="true"
      data-initials={initials(props.name)}
    />
  );
}

/** A carrier's tile by id: looks its logo up in the carrier list. */
export function CarrierLogo(props: {
  readonly carrier: string;
  readonly size?: number;
}): ReactNode {
  const carriers = useCarriers();
  const known = carriers.data?.find((carrier) => carrier.id === props.carrier);
  return (
    <LogoTile
      carrier={props.carrier}
      name={known?.name ?? props.carrier}
      logo={known?.logo ?? null}
      {...(props.size === undefined ? {} : { size: props.size })}
    />
  );
}
