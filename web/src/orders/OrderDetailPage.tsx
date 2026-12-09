/**
 * One order: rename, archive or delete it, its items, parcels and returns, in one of three layouts
 * this browser remembers: two columns with a facts box (default), one column with a facts line, or
 * detail cards like a parcel's page.
 */
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Columns2, LayoutGrid, RotateCcw, Rows3 } from "lucide-react";
import type { ReactNode } from "react";
import { keys, useDeleteOrder, useOrder, useUpdateOrder } from "../api/queries";
import type { Order } from "../api/types";
import { useIsAdmin } from "../auth/session";
import { useProviderName } from "../components/CarrierLogo";
import { OrderPicture } from "../components/EntityPicture";
import { ArchiveButton, DeleteButton } from "../components/RecordActions";
import { Segmented } from "../components/Segmented";
import { Timed } from "../components/Time";
import { ErrorNotice, Spinner } from "../components/ui";
import { t } from "../i18n";
import { useStoredChoice } from "../lib/stored-choice";
import { timeMark } from "../lib/time-mark";
import { InlineTitle } from "../parcels/InlineEdit";
import { OrderBadges, OrderShopLink } from "./parts";
import {
  ArchiveNote,
  OrderFacts,
  OrderFactsLine,
  OrderItems,
  OrderParcelsSection,
  OrderReturns,
} from "./sections";

const LAYOUTS = ["columns", "single", "cards"] as const;
type Layout = (typeof LAYOUTS)[number];

const LAYOUT_ICONS: Readonly<Record<Layout, ReactNode>> = {
  columns: <Columns2 size={16} aria-hidden="true" />,
  single: <Rows3 size={16} aria-hidden="true" />,
  cards: <LayoutGrid size={16} aria-hidden="true" />,
};

/** Where this browser keeps the chosen layout. */
export const ORDER_LAYOUT_KEY = "open-parcels.order-layout";

function Actions({ order }: { readonly order: Order }): ReactNode {
  const canEdit = useIsAdmin();
  const update = useUpdateOrder(order.id);
  const remove = useDeleteOrder();
  const client = useQueryClient();
  const navigate = useNavigate();
  return (
    <div className="detail-head-actions order-head-actions">
      <OrderShopLink order={order} />
      {canEdit ? (
        <>
          <ArchiveButton
            archived={order.archived}
            pending={update.isPending}
            archiveLabel={t.orders.archiveAction}
            restoreLabel={t.orders.unarchive}
            onChange={(archived) => {
              update.mutate({ archived });
            }}
          />
          {order.archive_mode === "automatic" ? null : (
            <button
              type="button"
              className="button small"
              disabled={update.isPending}
              title={t.orders.archiveAutomaticallyHint}
              onClick={() => {
                update.mutate({ archived: null });
              }}
            >
              <RotateCcw size={14} aria-hidden="true" /> {t.orders.archiveAutomatically}
            </button>
          )}
          <DeleteButton
            label={t.orders.delete}
            question={t.orders.deleteQuestion}
            onDelete={() => {
              remove.mutate(order.id, {
                onSuccess: () => {
                  void navigate({ to: "/orders" }).then(() => {
                    client.removeQueries({ queryKey: keys.order(order.id), exact: true });
                  });
                },
              });
            }}
          />
          <ErrorNotice error={update.error ?? remove.error} />
        </>
      ) : null}
    </div>
  );
}

/**
 * The title once, with the shop and what the title leaves out around it. The card layout titles
 * the order by its number under "Shop · Order", as a parcel's page titles a parcel; the others by
 * its name ("Amazon 304-…", or its label) with the shop and date under it.
 */
function Header(props: { readonly order: Order; readonly layout: Layout }): ReactNode {
  const { order, layout } = props;
  const update = useUpdateOrder(order.id);
  const shop = useProviderName(order.shop);
  const labelled = order.label !== null;
  const number = labelled ? order.order_number : null;
  const above =
    layout === "cards" ? [shop, [t.orders.order, number].filter(Boolean).join(" ")] : [];
  const below =
    layout === "cards"
      ? []
      : [
          labelled || layout === "columns" ? shop : null,
          number,
          layout === "columns" && order.placed_at !== null
            ? t.orders.placed({ when: timeMark(order.placed_at) })
            : null,
        ].filter((part) => part !== null);
  return (
    <div className="detail-head order-head-compact">
      <OrderPicture order={order} size={layout === "cards" ? 72 : 56} />
      <div className="detail-head-text">
        {above.length === 0 ? null : <div className="muted">{above.join(" · ")}</div>}
        <InlineTitle
          titleId="order-title"
          shown={layout === "cards" ? (order.label ?? order.order_number) : order.display_name}
          label={order.label}
          placeholder={`${shop} ${order.order_number}`}
          error={update.error}
          onSave={(label) => {
            update.mutate({ label });
          }}
        />
        {below.length === 0 ? null : (
          <div className="muted">
            <Timed text={below.join(" · ")} />
          </div>
        )}
      </div>
      <div className="order-head-side">
        <OrderBadges order={order} />
        <Actions order={order} />
      </div>
    </div>
  );
}

/** A: header, then items and parcels beside a facts box. */
function ColumnsLayout({ order }: { readonly order: Order }): ReactNode {
  return (
    <div className="glass-panel panel order-page">
      <Header order={order} layout="columns" />
      <div className="order-columns">
        <aside className="order-facts-box">
          <OrderFacts order={order} deadline />
        </aside>
        <div className="order-main">
          <OrderItems order={order} />
          <OrderParcelsSection order={order} progress />
          <OrderReturns order={order} window={false} />
        </div>
      </div>
    </div>
  );
}

/** B: header, one facts line, then items, parcels and returns under each other. */
function SingleLayout({ order }: { readonly order: Order }): ReactNode {
  return (
    <div className="glass-panel panel order-page">
      <Header order={order} layout="single" />
      <OrderFactsLine order={order} />
      <OrderItems order={order} />
      <OrderParcelsSection order={order} progress={false} />
      <OrderReturns order={order} window={false} />
      <p className="muted order-view-help">
        <ArchiveNote order={order} />
      </p>
    </div>
  );
}

/** C: a header card, then a card each for details, returns, items and parcels. */
function CardsLayout({ order }: { readonly order: Order }): ReactNode {
  const returns = order.returns.length > 0 || order.return_until !== null;
  return (
    <div className="order-page stack">
      <div className="glass-panel panel">
        <Header order={order} layout="cards" />
      </div>
      <div className="order-detail-cards">
        <div className="glass-panel panel">
          <section className="detail-section" aria-labelledby="order-details-title">
            <h2 id="order-details-title">{t.parcels.details}</h2>
            <OrderFacts order={order} deadline={false} />
          </section>
        </div>
        {returns ? (
          <div className="glass-panel panel">
            <OrderReturns order={order} window />
          </div>
        ) : null}
        <div className="glass-panel panel">
          <OrderItems order={order} />
        </div>
        <div className="glass-panel panel">
          <OrderParcelsSection order={order} progress />
        </div>
      </div>
    </div>
  );
}

const LAYOUT_VIEWS: Readonly<Record<Layout, (props: { readonly order: Order }) => ReactNode>> = {
  columns: ColumnsLayout,
  single: SingleLayout,
  cards: CardsLayout,
};

export function OrderDetailPage({ orderId }: { readonly orderId: string }): ReactNode {
  const query = useOrder(orderId);
  const order = query.data;
  const [layout, setLayout] = useStoredChoice(ORDER_LAYOUT_KEY, LAYOUTS, "columns");
  const View = LAYOUT_VIEWS[layout];
  return (
    <section aria-labelledby="order-title" className="stack">
      <div className="detail-bar">
        <Link to="/orders" className="back-link">
          <ArrowLeft size={20} aria-hidden="true" /> {t.orders.allOrders}
        </Link>
        <Segmented
          legend={t.orders.layout.legend}
          name="order-layout"
          options={LAYOUTS.map((value) => ({
            value,
            label: t.orders.layout[value],
            icon: LAYOUT_ICONS[value],
          }))}
          value={layout}
          onChange={setLayout}
        />
      </div>
      <ErrorNotice error={query.error} />
      {order === undefined ? query.isPending ? <Spinner /> : null : <View order={order} />}
    </section>
  );
}
