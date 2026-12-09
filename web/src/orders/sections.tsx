/** The parts of an order's page (`OrderDetailPage`). */
import type { ReactNode } from "react";
import { Time, Timed } from "../components/Time";
import type { Order } from "../api/types";
import { t } from "../i18n";
import { formatMoment } from "../lib/format";
import { timeMark } from "../lib/time-mark";
import { ItemList } from "../parcels/ItemList";
import { formatDay, ReturnCard } from "../returns/parts";
import { formatTotal, noParcelText, OrderParcels, OrderProgress } from "./parts";

/** Says in words why the order is (or is not) in the archive. */
export function archiveExplanation(order: Order): string {
  switch (order.archive_mode) {
    case "archived":
      return t.orders.archive.archived;
    case "kept":
      return t.orders.archive.kept;
    case "automatic":
      if (order.status === "cancelled" || order.status === "refunded") {
        return order.archived
          ? t.orders.archive.endedArchived({ status: order.status })
          : t.orders.archive.endedPending({ status: order.status });
      }
      return order.archived ? t.orders.archive.parcelsArchived : t.orders.archive.parcelsPending;
  }
}

/** Why the order is (not) archived, and since when. */
function ArchiveNote({ order }: { readonly order: Order }): ReactNode {
  return (
    <>
      {archiveExplanation(order)}
      {order.archived_at === null ? null : (
        <Timed text={t.orders.archive.archivedAt({ when: timeMark(order.archived_at) })} />
      )}
    </>
  );
}

/** The order's lines. Which parcel carries one is said only when the order has several. */
export function OrderItems({ order }: { readonly order: Order }): ReactNode {
  return (
    <section className="detail-section" aria-labelledby="order-items-title">
      <h2 id="order-items-title">{t.orders.items}</h2>
      {order.items.length === 0 ? (
        <p className="muted">{t.orders.itemsMissing}</p>
      ) : (
        <ItemList
          items={order.items}
          note={(_item, index) => {
            const parcelId = order.items[index]?.parcel_id ?? null;
            if (parcelId === null) return t.orders.itemParcelUnknown;
            // One parcel carries everything: naming it would only repeat the item.
            if (order.parcels.length < 2) return null;
            const carrying = order.parcels.find((parcel) => parcel.id === parcelId);
            return carrying === undefined
              ? null
              : t.orders.itemIn({ tracking: carrying.tracking_number });
          }}
        />
      )}
    </section>
  );
}

/** The order's parcels and how many arrived. */
export function OrderParcelsSection(props: { readonly order: Order }): ReactNode {
  const { order } = props;
  const none = order.parcels.length === 0;
  return (
    <section className="detail-section" aria-labelledby="order-parcels-title">
      <h2 id="order-parcels-title">{t.orders.parcels}</h2>
      {!none ? <OrderProgress order={order} /> : null}
      {none ? (
        <p className="muted">
          {t.orders.sentence({
            text: order.digital ? t.orders.digitalNoParcel : noParcelText(order.status),
          })}
        </p>
      ) : (
        <OrderParcels order={order} />
      )}
    </section>
  );
}

/** The order's returns, when any was started (the deadline is in the facts box). */
export function OrderReturns({ order }: { readonly order: Order }): ReactNode {
  if (order.returns.length === 0) return null;
  return (
    <section className="detail-section" aria-labelledby="order-returns-title">
      <h2 id="order-returns-title">{t.orders.returns}</h2>
      {order.returns.map((entry) => (
        <ReturnCard key={entry.id} entry={entry} />
      ))}
    </section>
  );
}

/** Placed, total, return deadline and the archive rule. */
export function OrderFacts({ order }: { readonly order: Order }): ReactNode {
  const total = formatTotal(order.total);
  const rows: [string, ReactNode][] = [];
  if (order.placed_at !== null) {
    rows.push([
      t.orders.columns.placed,
      <>
        {formatMoment(order.placed_at)}{" "}
        <span className="muted">
          (<Time at={order.placed_at} />)
        </span>
      </>,
    ]);
  }
  if (total !== null) rows.push([t.orders.columns.total, total]);
  if (order.return_until !== null) {
    rows.push([t.orders.columns.returnUntil, formatDay(order.return_until)]);
  }
  rows.push([t.orders.archiveFact, <ArchiveNote order={order} />]);
  return (
    <dl className="facts order-facts">
      {rows.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
