/**
 * One order: rename, archive or delete it, its items, parcels and returns beside a facts box. Its
 * only layout; a custom theme can rearrange it.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { keys, useDeleteOrder, useOrder, useUpdateOrder } from "../api/queries";
import type { Order } from "../api/types";
import { useIsAdmin } from "../auth/session";
import { useProviderName } from "../components/CarrierLogo";
import { OrderPicture } from "../components/EntityPicture";
import { ArchiveButton, DeleteButton } from "../components/RecordActions";
import { Timed } from "../components/Time";
import { ErrorNotice, Spinner } from "../components/ui";
import { t } from "../i18n";
import { timeMark } from "../lib/time-mark";
import { InlineTitle } from "../parcels/InlineEdit";
import { useOrdersListLink } from "./list-return";
import { OrderBadges, OrderShopLink } from "./parts";
import { OrderFacts, OrderItems, OrderParcelsSection, OrderReturns } from "./sections";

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

/** The title once, by the order's name ("Amazon 304-…", or its label), with the shop and date under it. */
function Header({ order }: { readonly order: Order }): ReactNode {
  const update = useUpdateOrder(order.id);
  const shop = useProviderName(order.shop);
  const below = [
    shop,
    order.label === null ? null : order.order_number,
    order.placed_at === null ? null : t.orders.placed({ when: timeMark(order.placed_at) }),
  ].filter((part) => part !== null);
  return (
    <div className="detail-head order-head-compact">
      <OrderPicture order={order} size={56} />
      <div className="detail-head-text">
        <InlineTitle
          titleId="order-title"
          shown={order.display_name}
          label={order.label}
          placeholder={`${shop} ${order.order_number}`}
          error={update.error}
          onSave={(label) => {
            update.mutate({ label });
          }}
        />
        <div className="muted">
          <Timed text={below.join(" · ")} />
        </div>
      </div>
      <div className="order-head-side">
        <OrderBadges order={order} />
        <Actions order={order} />
      </div>
    </div>
  );
}

export function OrderDetailPage({ orderId }: { readonly orderId: string }): ReactNode {
  const query = useOrder(orderId);
  const order = query.data;
  const back = useOrdersListLink();
  return (
    <section aria-labelledby="order-title" className="stack">
      <div className="detail-bar">
        <a href={back.href} onClick={back.onClick} className="back-link">
          <ArrowLeft size={20} aria-hidden="true" /> {t.orders.allOrders}
        </a>
      </div>
      <ErrorNotice error={query.error} />
      {order === undefined ? (
        query.isPending ? (
          <Spinner />
        ) : null
      ) : (
        <div className="glass-panel panel order-page">
          <Header order={order} />
          <div className="order-columns">
            <aside className="order-facts-box">
              <OrderFacts order={order} />
            </aside>
            <div className="order-main">
              <OrderItems order={order} />
              <OrderParcelsSection order={order} />
              <OrderReturns order={order} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
