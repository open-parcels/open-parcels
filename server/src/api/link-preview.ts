import { escapeHtml } from "../net/html.js";
import type { Order } from "../domain/order-lifecycle.js";
import type { Parcel } from "../domain/parcel.js";

/**
 * Link previews: the Open Graph tags chat apps (Discord, Telegram, Slack, ...) read from a page
 * they are sent a link to. They fetch it without a login, so previews are off until switched on
 * (owner 2026-12-28), and then carry only what the owner chose to show anyone holding a link
 * (2026-12-23): what is coming, from which shop, how far it got and its pictures, never an account
 * name, an email address or the home address. So the receiver,
 * the connections, the address of a location and an outgoing parcel's sender stay out.
 */
export interface LinkPreview {
  readonly title: string;
  readonly description: string;
  /** Path of the picture under the server's base, or null when there is none. */
  readonly image: string | null;
}

export interface LinkPreviewSources {
  /** OPENPARCELS_LINK_PREVIEWS, read on every request: off, a page tells only the app's name. */
  readonly enabled: () => boolean;
  readonly parcel: (id: string) => Promise<Parcel | undefined>;
  readonly order: (id: string) => Promise<Order | undefined>;
  readonly picture: (kind: "parcels" | "orders", id: string) => string;
  readonly timeZone: string;
}

const SITE = "Open Parcels";
const MAX_DESCRIPTION = 300;
const DETAIL =
  /^\/(parcels|orders)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const PAGES: Readonly<Record<string, string>> = {
  "/": "Parcels",
  "/orders": "Orders",
  "/returns": "Returns",
  "/map": "Map",
  "/calendar": "Calendar",
};

/** `in_transit` as "In transit". */
function words(status: string): string {
  const text = status.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function day(iso: string, timeZone: string): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
}

function itemList(titles: readonly string[]): string | null {
  if (titles.length === 0) return null;
  const shown = titles.slice(0, 3).join(", ");
  return titles.length > 3 ? `${shown} +${titles.length - 3} more` : shown;
}

function joined(parts: readonly (string | null)[]): string {
  const text = parts.filter((part): part is string => part !== null && part !== "").join(" · ");
  return text.length > MAX_DESCRIPTION ? `${text.slice(0, MAX_DESCRIPTION - 1)}…` : text;
}

function parcelPreview(parcel: Parcel, sources: LinkPreviewSources): LinkPreview {
  const zone = sources.timeZone;
  const when = parcel.delivered
    ? parcel.delivered_at === null
      ? null
      : `delivered ${day(parcel.delivered_at, zone)}`
    : parcel.expected_days !== null
      ? `expected ${day(parcel.expected_days.from, zone)}`
      : parcel.expected_from === null
        ? null
        : `expected ${day(parcel.expected_from, zone)}`;
  const shop = parcel.orders[0]?.shop ?? (parcel.direction === "receiving" ? parcel.sender : null);
  const scan = parcel.delivered ? null : (parcel.last_scan?.name ?? null);
  return {
    title: parcel.display_name,
    description: joined([
      words(parcel.status),
      parcel.carrier,
      when,
      shop === null ? null : `from ${shop}`,
      scan === null ? null : `last seen in ${scan}`,
      itemList(parcel.items.map((item) => item.title)),
    ]),
    image: parcel.items.some((item) => item.image_url !== null)
      ? sources.picture("parcels", parcel.id)
      : null,
  };
}

function orderPreview(order: Order, sources: LinkPreviewSources): LinkPreview {
  const parcels =
    order.parcel_count === 0 ? null : `${order.delivered_count}/${order.parcel_count} delivered`;
  const total =
    order.total === null ? null : `${order.total.amount.toFixed(2)} ${order.total.currency}`;
  return {
    title: order.display_name,
    description: joined([
      words(order.status),
      order.shop,
      parcels,
      total,
      itemList(order.items.map((item) => item.title)),
    ]),
    image: order.items.some((item) => item.image_url !== null)
      ? sources.picture("orders", order.id)
      : null,
  };
}

/** The preview for a page of the web UI (a path below its base), or null for a generic one. */
export async function linkPreview(
  page: string,
  sources: LinkPreviewSources,
): Promise<LinkPreview | null> {
  if (!sources.enabled()) return null;
  const match = DETAIL.exec(page);
  if (match?.[2] !== undefined) {
    if (match[1] === "parcels") {
      const parcel = await sources.parcel(match[2]);
      return parcel === undefined ? null : parcelPreview(parcel, sources);
    }
    const order = await sources.order(match[2]);
    return order === undefined ? null : orderPreview(order, sources);
  }
  const name = PAGES[page];
  return name === undefined ? null : { title: name, description: "", image: null };
}

/** The `<meta>` tags for a preview; `root` (the UI's absolute address) makes the picture's absolute. */
export function previewTags(preview: LinkPreview | null, root: string): string {
  const title = preview === null ? SITE : `${preview.title} – ${SITE}`;
  const tags: [string, string][] = [
    ["og:site_name", SITE],
    ["og:type", "website"],
    ["og:title", title],
  ];
  if (preview !== null && preview.description !== "") {
    tags.push(["og:description", preview.description]);
  }
  const image = preview?.image ?? null;
  tags.push(
    ["og:image", `${root}${image === null ? "icon-192.png" : image.slice(1)}`],
    ["twitter:card", image === null ? "summary" : "summary_large_image"],
  );
  const metas = tags.map(
    ([key, value]) => `<meta property="${key}" content="${escapeHtml(value)}" />`,
  );
  if (preview !== null && preview.description !== "") {
    metas.push(`<meta name="description" content="${escapeHtml(preview.description)}" />`);
  }
  return metas.join("\n    ");
}
