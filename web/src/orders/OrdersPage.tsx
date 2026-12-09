/**
 * Orders from shop connections and mails, sorted into open, delivered and archived; shown as a
 * table (default) or as cards, as this browser last chose.
 */
import { Timed } from "../components/Time";
import { useProviderName } from "../components/CarrierLogo";
import { OrderPicture } from "../components/EntityPicture";
import { Segmented } from "../components/Segmented";
import { Link } from "@tanstack/react-router";
import { ShoppingBag } from "lucide-react";
import type { ReactNode } from "react";
import { pickOne, useUrlParam } from "../lib/urlState";
import { useStoredChoice } from "../lib/stored-choice";
import { useOrders } from "../api/queries";
import type { Order, OrderSort, OrderView } from "../api/types";
import { useTableSearch, useTableSort } from "../components/DataTable";
import { ErrorNotice, Spinner } from "../components/ui";
import { t } from "../i18n";
import {
  OrderBadges,
  OrderParcels,
  OrderProgress,
  OrderShopLink,
  orderSummary,
  ORDER_VIEW_TABS,
} from "./parts";
import { ORDER_DEFAULT_SORT, ORDER_SORT_COLUMNS, OrderTable } from "./OrderTable";

function OrderCard({ order }: { readonly order: Order }): ReactNode {
  const titleId = `order-${order.id}`;
  const summary = orderSummary(order);
  const shop = useProviderName(order.shop);
  const pictured = order.items.some((item) => item.image_url !== null);
  return (
    <section className="glass-panel order-card" aria-labelledby={titleId}>
      <div className="order-head">
        <OrderPicture order={order} size={pictured ? 88 : 40} />
        <div className="order-head-text">
          <h2 id={titleId}>
            <Link to="/orders/$orderId" params={{ orderId: order.id }}>
              {order.label ?? shop}
            </Link>
          </h2>
          <span className="mono muted">
            {order.label === null ? order.order_number : `${shop} ${order.order_number}`}
          </span>
        </div>
        <OrderBadges order={order} />
        <OrderShopLink order={order} iconOnly />
      </div>
      {summary === "" ? null : (
        <div className="muted">
          <Timed text={summary} />
        </div>
      )}
      <OrderProgress order={order} />
      <OrderParcels order={order} />
    </section>
  );
}

function OrderCards(props: {
  readonly orders: Order[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly onMore: () => void;
}): ReactNode {
  return (
    <>
      <div className="order-grid">
        {props.orders.map((order) => (
          <OrderCard key={order.id} order={order} />
        ))}
      </div>
      {props.hasMore ? (
        <button
          type="button"
          className="button show-more"
          disabled={props.loadingMore}
          onClick={props.onMore}
        >
          {t.common.loadMore}
        </button>
      ) : null}
    </>
  );
}

const VIEWS: readonly OrderView[] = ["open", "delivered", "archived", "all"];

const DISPLAYS = ["table", "cards"] as const;

/** Where this browser keeps the table-or-cards choice. */
export const ORDER_DISPLAY_KEY = "open-parcels.orders-display";

/** Linkable: `?view=open|delivered|archived|all`, `?sort=-total`, `?q=…` (the table's search). */
export function OrdersPage(): ReactNode {
  const [viewParam, setViewParam] = useUrlParam("view");
  const view = pickOne(viewParam, VIEWS, "open");
  const setView = (next: OrderView): void => {
    setViewParam(next === "open" ? null : next);
  };
  const [display, setDisplay] = useStoredChoice(ORDER_DISPLAY_KEY, DISPLAYS, "table");
  const [sorting, setSorting] = useTableSort("sort", ORDER_SORT_COLUMNS, ORDER_DEFAULT_SORT);
  const search = useTableSearch("q");
  const sort = sorting[0] ?? { id: "placed", desc: true };
  // The search box is the table's: the cards show the whole view.
  const orders = useOrders(
    view,
    `${sort.desc ? "-" : ""}${sort.id}` as OrderSort,
    display === "table" ? search.applied : "",
  );
  const tab = ORDER_VIEW_TABS.find((entry) => entry.view === view);
  const list = orders.data?.pages.flat();
  const more = {
    hasMore: orders.hasNextPage,
    loadingMore: orders.isFetchingNextPage,
    onMore: () => {
      void orders.fetchNextPage();
    },
  };

  return (
    <section aria-labelledby="orders-title" className="stack">
      <div className="page-header glass-panel">
        <div className="page-title-row">
          <ShoppingBag size={22} className="page-icon" aria-hidden="true" />
          <h1 id="orders-title">{t.orders.title}</h1>
          <span className="page-count">
            {list?.length ?? 0}
            {orders.hasNextPage ? "+" : ""}
          </span>
        </div>
        <Segmented
          legend={t.orders.show}
          name="order-view"
          options={ORDER_VIEW_TABS.map((entry) => ({ value: entry.view, label: entry.label }))}
          value={view}
          onChange={setView}
        />
        <Segmented
          legend={t.orders.display.legend}
          name="order-display"
          options={DISPLAYS.map((value) => ({ value, label: t.orders.display[value] }))}
          value={display}
          onChange={setDisplay}
        />
      </div>
      {tab === undefined ? null : <p className="muted order-view-help">{tab.help}</p>}
      <ErrorNotice error={orders.error} />
      {list === undefined ? (
        orders.isPending ? (
          <Spinner />
        ) : null
      ) : display === "table" ? (
        <OrderTable
          orders={list}
          {...more}
          sorting={sorting}
          onSortingChange={setSorting}
          search={search}
          emptyText={t.orders.views[view].empty}
        />
      ) : list.length === 0 ? (
        <div className="glass-panel empty-state">
          <ShoppingBag size={32} aria-hidden="true" />
          <p>{t.orders.views[view].empty}</p>
        </div>
      ) : (
        <OrderCards orders={list} {...more} />
      )}
    </section>
  );
}
