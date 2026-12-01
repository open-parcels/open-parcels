import type { ReactNode } from "react";
import { apiUrl } from "../api/fetcher";
import { t } from "../i18n";

interface PicturedItem {
  readonly title: string;
  readonly image_url: string | null;
}

/** Most tiles one thumbnail shows: 2×2 beside a parcel's name, 3×3 on an order card. */
const MAX_TILES = { small: 4, large: 9 } as const;

/**
 * How `count` pictures fill one square thumbnail of at most `max` tiles: how many pictures are
 * shown, and how many more the last tile counts ("+3") instead of showing its own.
 */
export function gridTiles(count: number, max: number): { shown: number; more: number } {
  if (count <= max) return { shown: count, more: 0 };
  return { shown: max - 1, more: count - (max - 1) };
}

/**
 * The item pictures as one square thumbnail of 1 to 4 tiles (small) or 1 to 9 (large), laid out
 * without empty cells by `data-tiles` (styles/detail.css); with more pictures the last tile counts
 * the rest. Small ones sit beside a parcel's name in the table (inside its link, so
 * the markup is phrasing content); large ones lead an order card.
 */
export function ItemPictures(props: {
  readonly items: readonly PicturedItem[];
  readonly size: "small" | "large";
}): ReactNode {
  const pictures = props.items.flatMap((item) =>
    item.image_url === null ? [] : [{ title: item.title, imageUrl: item.image_url }],
  );
  if (pictures.length === 0) return null;
  const { shown, more } = gridTiles(pictures.length, MAX_TILES[props.size]);
  const tiles = shown + (more > 0 ? 1 : 0);
  return (
    <span
      className={`item-pictures ${props.size}`}
      data-tiles={String(tiles)}
      role="list"
      aria-label={t.orders.items}
    >
      {pictures.slice(0, shown).map((item, index) => (
        <span role="listitem" key={`${item.imageUrl}-${String(index)}`} title={item.title}>
          <img src={apiUrl(item.imageUrl)} alt={item.title} loading="lazy" />
        </span>
      ))}
      {more > 0 ? (
        <span role="listitem" className="item-pictures-more">
          +{more}
        </span>
      ) : null}
    </span>
  );
}
