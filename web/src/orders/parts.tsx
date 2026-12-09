/** Pieces shared by the orders list and an order's page. */
import { timeMark } from "../lib/time-mark";
import { Timed } from "../components/Time";
import { Link } from "@tanstack/react-router";
import { ExternalLink, MapPin } from "lucide-react";
import type { ReactNode } from "react";
import type { Order, OrderStatus, OrderView, ParcelStatus } from "../api/types";
import { ProviderName, useProviderName } from "../components/CarrierLogo";
import { ParcelPicture } from "../components/EntityPicture";
import { deliveryLine, formatMoney } from "../lib/format";
import { safeHref } from "../lib/links";
import { t } from "../i18n";
import { ArchivedBadge, StatusBadge } from "../parcels/badges";

/** The parcel status whose colour an order status borrows. */
const STATUS_COLOUR: Readonly<Record<OrderStatus, ParcelStatus>> = {
  ordered: "registered",
  partly_shipped: "in_transit",
  shipped: "in_transit",
  partly_delivered: "out_for_delivery",
  delivered: "delivered",
  problem: "problem",
  cancelled: "unknown",
  refunded: "unknown",
};

/** The list's tabs, with what each one holds; "all" is reachable from the page (OP-153). */
export const ORDER_VIEW_TABS: readonly {
  readonly view: OrderView;
  readonly label: string;
  readonly help: string;
}[] = (["open", "delivered", "archived", "all"] as const).map((view) => ({
  view,
  label: t.orders.views[view].label,
  help: t.orders.views[view].help,
}));

export function OrderStatusBadge({ status }: { readonly status: OrderStatus }): ReactNode {
  return <span className={`badge status-${STATUS_COLOUR[status]}`}>{t.orders.status[status]}</span>;
}

export function OrderBadges({ order }: { readonly order: Order }): ReactNode {
  return (
    <span className="order-badges">
      <OrderStatusBadge status={order.status} />
      {order.archived ? <ArchivedBadge /> : null}
    </span>
  );
}

/**
 * "Open at Amazon": the order on the shop's own site, in a new tab; nothing when the shop gave no
 * address. `iconOnly` draws just the arrow (a table row), named for assistive tech and on hover.
 */
export function OrderShopLink(props: {
  readonly order: Pick<Order, "shop" | "url">;
  readonly iconOnly?: boolean;
}): ReactNode {
  const shop = useProviderName(props.order.shop);
  const href = safeHref(props.order.url);
  if (href === null) return null;
  const label = t.orders.openAtShop({ shop });
  return (
    <a
      className={props.iconOnly === true ? "icon-button shop-link" : "button small shop-link"}
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={props.iconOnly === true ? label : undefined}
      title={props.iconOnly === true ? label : undefined}
    >
      <ExternalLink size={14} aria-hidden="true" />
      {props.iconOnly === true ? null : label}
    </a>
  );
}

/**
 * What names an order in a list, the table's row and a card alike: its own label, else its first
 * item's title (and how many more), else its name ("Amazon 304-…").
 */
export function orderTitle(order: Order): { readonly title: string; readonly more: number } {
  const first = order.items[0]?.title;
  if (order.label !== null || first === undefined) return { title: order.display_name, more: 0 };
  return { title: first, more: order.items.length - 1 };
}

/**
 * A parcel card's title beside the order's items: a parcel named after one of them (as parcels
 * are by default) would only repeat it, so it goes by its tracking number then.
 */
function parcelCardTitle(parcel: Order["parcels"][number], items: Order["items"]): string {
  // Mails shorten titles ("UGREEN USB WLAN Stick for PC…"): a shortened one counts as well.
  const name = parcel.display_name.replace(/\s*(\.\.\.|…)$/u, "");
  const shortened = name !== parcel.display_name;
  const repeats = items.some((item) =>
    shortened ? name.length >= 8 && item.title.startsWith(name) : item.title === name,
  );
  return repeats ? parcel.tracking_number : parcel.display_name;
}

export function formatTotal(total: Order["total"]): string | null {
  if (total === null) return null;
  const amount = formatMoney(total.amount, total.currency);
  // Some lines have no price: the order cost at least this much.
  return total.partial ? t.orders.totalFrom({ amount }) : amount;
}

/** "Placed 3 days ago · 2 items · 39,90 €", shown with `Timed`. */
export function orderSummary(order: Order): string {
  const total = formatTotal(order.total);
  const count = order.items.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
  return [
    order.placed_at === null ? null : t.orders.placed({ when: timeMark(order.placed_at) }),
    count === 0 ? null : t.orders.itemCount({ count }),
    total,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

export function OrderProgress({ order }: { readonly order: Order }): ReactNode {
  if (order.parcel_count === 0) {
    return (
      <div className="eta-label">
        {order.digital ? t.orders.digitalNoParcel : noParcelText(order.status)}
      </div>
    );
  }
  return (
    <div>
      <div className="eta-label">
        {t.orders.deliveredOf({ delivered: order.delivered_count, total: order.parcel_count })}
      </div>
      <OrderProgressBar order={order} />
    </div>
  );
}

/** How many of the order's parcels arrived, as a bar; nothing while it has none. */
function OrderProgressBar({ order }: { readonly order: Order }): ReactNode {
  if (order.parcel_count === 0) return null;
  return (
    <div
      className="order-progress"
      role="progressbar"
      aria-label={t.orders.deliveredParcels}
      aria-valuemin={0}
      aria-valuemax={order.parcel_count}
      aria-valuenow={order.delivered_count}
    >
      <span style={{ width: `${(order.delivered_count / order.parcel_count) * 100}%` }} />
    </div>
  );
}

/** The order's parcels, each linking to its page, with status and where it is. */
export function OrderParcels({ order }: { readonly order: Order }): ReactNode {
  if (order.parcels.length === 0) return null;
  return (
    <ul className="parcel-list">
      {order.parcels.map((parcel) => {
        const line = deliveryLine(parcel);
        const place = parcel.location?.name ?? null;
        const title = parcelCardTitle(parcel, order.items);
        return (
          <li key={parcel.id}>
            <Link to="/parcels/$parcelId" params={{ parcelId: parcel.id }} className="parcel-card">
              <ParcelPicture
                parcel={{
                  id: parcel.id,
                  carrier: parcel.carrier,
                  items: order.items.filter((item) => item.parcel_id === parcel.id),
                }}
              />
              <div className="parcel-card-body">
                <div className="parcel-card-title">{title}</div>
                <div className="parcel-card-meta">
                  <ProviderName id={parcel.carrier} />
                  {/* The title is its tracking number already. */}
                  {title === parcel.tracking_number ? null : ` · ${parcel.tracking_number}`}
                </div>
                {line === null ? null : (
                  <div className="parcel-card-eta">
                    <Timed text={line} />
                  </div>
                )}
                {place === null || parcel.delivered ? null : (
                  <div className="parcel-card-meta">
                    <MapPin size={12} aria-hidden="true" /> {place}
                  </div>
                )}
              </div>
              <StatusBadge status={parcel.status} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** What an order without parcels says where the parcels would be. */
export function noParcelText(status: OrderStatus): string {
  switch (status) {
    case "cancelled":
    case "refunded":
      return t.orders.noParcel;
    case "shipped":
    case "delivered":
      return t.orders.noTrackedParcel;
    case "ordered":
    case "partly_shipped":
    case "partly_delivered":
    case "problem":
      return t.orders.noParcelYet;
  }
}
