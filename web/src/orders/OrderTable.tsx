/** The orders as a table like the parcel list's: item titles first, sorted and paged by the server. */
import { Link } from "@tanstack/react-router";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import type { ReactNode } from "react";
import type { Order } from "../api/types";
import { useProviderName } from "../components/CarrierLogo";
import { DataTable, type TableSearch } from "../components/DataTable";
import { OrderPicture } from "../components/EntityPicture";
import { Time } from "../components/Time";
import { t } from "../i18n";
import { formatNumber } from "../lib/locale";
import { ArchivedBadge } from "../parcels/badges";
import { formatDay } from "../returns/parts";
import { formatTotal, OrderShopLink, OrderStatusBadge } from "./parts";

/** The columns the server sorts by (`sort` of `GET /api/v1/orders`). */
export const ORDER_SORT_COLUMNS = ["name", "status", "total", "return_until", "placed"] as const;

export const ORDER_DEFAULT_SORT: SortingState = [{ id: "placed", desc: true }];

/** The order's own label, else its first item's title (and how many more), else its name. */
function orderTitle(order: Order): { readonly title: string; readonly more: number } {
  const first = order.items[0]?.title;
  if (order.label !== null || first === undefined) return { title: order.display_name, more: 0 };
  return { title: first, more: order.items.length - 1 };
}

function OrderCell({ order }: { readonly order: Order }): ReactNode {
  const shop = useProviderName(order.shop);
  const { title, more } = orderTitle(order);
  return (
    <Link to="/orders/$orderId" params={{ orderId: order.id }} className="row-link">
      <OrderPicture order={order} size={40} />
      <span className="cell-title">
        <span>
          <strong>{title}</strong>
          {more === 0 ? null : (
            <span className="muted"> {t.orders.moreItems({ count: more })}</span>
          )}
          {order.archived ? (
            <>
              {" "}
              <ArchivedBadge />
            </>
          ) : null}
        </span>
        <span className="mono">
          {shop} · {order.order_number}
        </span>
      </span>
    </Link>
  );
}

const column = createColumnHelper<Order>();

/** A muted dash where an order has no value. */
const NONE = <span className="muted">—</span>;

const COLUMNS = [
  column.accessor("display_name", {
    id: "name",
    header: t.orders.columns.order,
    cell: (info) => <OrderCell order={info.row.original} />,
  }),
  column.accessor("status", {
    id: "status",
    header: t.orders.columns.status,
    cell: (info) => <OrderStatusBadge status={info.getValue()} />,
  }),
  column.display({
    id: "parcels",
    header: t.orders.columns.parcels,
    cell: (info) => {
      const order = info.row.original;
      return order.parcel_count === 0
        ? NONE
        : `${formatNumber(order.delivered_count)}/${formatNumber(order.parcel_count)}`;
    },
  }),
  column.accessor((order) => formatTotal(order.total), {
    id: "total",
    header: t.orders.columns.total,
    cell: (info) => {
      const total = info.getValue();
      return total === null ? NONE : <span className="cell-number">{total}</span>;
    },
  }),
  column.accessor("return_until", {
    id: "return_until",
    header: t.orders.columns.returnUntil,
    cell: (info) => {
      const day = info.getValue();
      return day === null ? NONE : formatDay(day);
    },
  }),
  column.accessor("placed_at", {
    id: "placed",
    header: t.orders.columns.placed,
    cell: (info) => {
      const at = info.getValue();
      return at === null ? NONE : <Time at={at} />;
    },
  }),
  column.display({
    id: "shop_link",
    header: () => <span className="visually-hidden">{t.orders.columns.shopPage}</span>,
    cell: (info) => <OrderShopLink order={info.row.original} iconOnly />,
  }),
];

export function OrderTable(props: {
  readonly orders: Order[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly onMore: () => void;
  readonly sorting: SortingState;
  readonly onSortingChange: (next: SortingState) => void;
  readonly search: TableSearch;
  readonly emptyText: string;
}): ReactNode {
  return (
    <DataTable
      caption={t.orders.title}
      columns={COLUMNS}
      data={props.orders}
      hasMore={props.hasMore}
      loadingMore={props.loadingMore}
      onMore={props.onMore}
      sorting={props.sorting}
      onSortingChange={props.onSortingChange}
      search={props.search}
      searchLabel={t.orders.searchOrders}
      emptyText={props.emptyText}
    />
  );
}
