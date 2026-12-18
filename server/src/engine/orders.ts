import type { Transaction } from "kysely";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import {
  asReportedOrderStatus,
  isDigitalShop,
  nextReportedStatus,
  type ReportedOrderStatus,
} from "../domain/order.js";
import type { Order } from "../domain/order-lifecycle.js";
import { appendEvent } from "../events/bus.js";
import type { UpdateLog } from "../events/changes.js";
import type { OrderSnapshot } from "../provider/snapshot.js";
import { createOrder, findOrder, shopOrderUrl, type OrderRow } from "./order-rows.js";
import { recordTimeline } from "./timeline.js";

type Trx = Transaction<Database>;

export interface OrderEnv {
  readonly clock: Clock;
  /** The order as the API shows it, read inside the transaction; undefined when hidden. */
  readonly orderView: (trx: Trx, id: string) => Promise<Order | undefined>;
  /** Set while an import job's results are stored: the orders they start are imported. */
  readonly importedAt?: string | null;
  /** Remembers the order as it is before the first change, for `order.updated` (`changes.ts`). */
  readonly updates: Pick<UpdateLog, "order" | "started">;
}

/** A digital shop's order is delivered once it is placed: there is no parcel to wait for. */
function reportedStatus(shop: string, status: ReportedOrderStatus): ReportedOrderStatus {
  return status === "ordered" && isDigitalShop(shop) ? "delivered" : status;
}

/** An item title as emails shorten it, for comparing lines. */
/** A title an email cut short ("Some product…"): only such a title may stand for a longer one. */
function truncated(title: string): boolean {
  return /(?:\.{2,}|…)\s*$/u.test(title);
}

function titleKey(title: string): string {
  return title
    .replace(/(?:\.{2,}|…)\s*$/u, "")
    .trim()
    .toLowerCase();
}

/** Adds the titles the order does not list yet; returns how many were added. */
async function addItems(trx: Trx, orderId: string, titles: readonly string[]): Promise<number> {
  if (titles.length === 0) return 0;
  const stored = await trx
    .selectFrom("order_items")
    .select(["title", "position"])
    .where("order_id", "=", orderId)
    .execute();
  const known = stored.map((item) => ({ key: titleKey(item.title), cut: truncated(item.title) }));
  let position = stored.reduce((max, item) => Math.max(max, item.position + 1), 0);
  let added = 0;
  for (const title of titles) {
    const key = titleKey(title);
    const cut = truncated(title);
    // "Some product…" in one email and "Some product, red" in another are one line; "Phone X"
    // and "Phone X Case" are two (AU-1-66): a prefix counts only from a title cut short.
    const same = known.some(
      (other) =>
        other.key === key ||
        (other.cut && key.startsWith(other.key)) ||
        (cut && other.key.startsWith(key)),
    );
    if (key === "" || same) {
      continue;
    }
    known.push({ key, cut });
    await trx
      .insertInto("order_items")
      .values({
        order_id: orderId,
        position,
        title,
        image_ref: null,
        url: null,
        external_id: null,
        quantity: null,
        price: null,
        currency: null,
        parcel_id: null,
      })
      .execute();
    position += 1;
    added += 1;
  }
  return added;
}

/**
 * The total after a report: the shop's own stated total wins (its latest), a payment service's
 * only fills the gap until the shop states one.
 */
function totalAfter(row: OrderRow | undefined, report: OrderSnapshot) {
  const stored = {
    total_amount: row?.total_amount ?? null,
    total_currency: row?.total_currency ?? null,
    total_source: row?.total_source ?? null,
  };
  if (report.total === null || (report.payment && stored.total_source === "shop")) return stored;
  return {
    total_amount: report.total.amount,
    total_currency: report.total.currency,
    total_source: report.payment ? ("payment" as const) : ("shop" as const),
  };
}

/**
 * The columns a report changes: the status moves on, the earliest report dates the order. A
 * report without a status keeps the stored one as it is.
 */
function changes(row: OrderRow | undefined, shop: string, report: OrderSnapshot) {
  const status =
    report.status === null
      ? (row?.status ?? null)
      : nextReportedStatus(
          asReportedOrderStatus(row?.status ?? null),
          reportedStatus(shop, report.status),
        );
  const placedAt = row?.placed_at ?? null;
  const dated =
    report.at !== null &&
    (placedAt === null || (report.status === "ordered" && report.at < placedAt))
      ? report.at
      : placedAt;
  // A report without the shop's page of the order keeps the one stored.
  const url = shopOrderUrl(report.order.url) ?? row?.url ?? null;
  return { status, placed_at: dated, url, ...totalAfter(row, report) };
}

async function fireCreated(trx: Trx, env: OrderEnv, id: string): Promise<number> {
  const order = await env.orderView(trx, id);
  if (order === undefined) return 0;
  const payload = { ...order, parcels: [] };
  await appendEvent(trx, env.clock, { type: "order.created", parcelId: null, payload });
  return 1;
}

/**
 * Stores one order report: finds the order by shop and order number (a payment receipt by the
 * shop's reference, see `findOrder`) or starts it, moves its reported status on, adds new items
 * and links the connection. Fires `order.created`; what changed about a known order is announced
 * once the run is stored.
 * A deleted order stays deleted.
 */
async function applyOrder(
  trx: Trx,
  env: OrderEnv,
  connectionId: string,
  report: OrderSnapshot,
): Promise<number> {
  const now = isoNow(env.clock);
  const row = await findOrder(trx, report.order);
  if (row !== undefined && row.deleted_at !== null) return 0;
  if (row !== undefined) await env.updates.order(row.id);
  const shop = row?.shop ?? report.order.shop;
  const next = changes(row, shop, report);
  const id =
    row?.id ?? (await createOrder(trx, report.order, now, { importedAt: env.importedAt ?? null }));
  if (row === undefined) {
    await trx.updateTable("orders").set(next).where("id", "=", id).execute();
  }
  const changed =
    row !== undefined &&
    (Object.keys(next) as (keyof typeof next)[]).some((key) => row[key] !== next[key]);
  if (changed) {
    await trx
      .updateTable("orders")
      .set({ ...next, updated_at: now })
      .where("id", "=", id)
      .execute();
  }
  await recordStatus(trx, env, id, row?.status ?? null, next.status);
  const added = await addItems(trx, id, report.items);
  await trx
    .insertInto("order_connections")
    .values({ order_id: id, connection_id: connectionId })
    .onConflict((oc) => oc.columns(["order_id", "connection_id"]).doNothing())
    .execute();
  if (row === undefined) {
    env.updates.started(id);
    return fireCreated(trx, env, id);
  }
  if (!changed && added > 0) {
    await trx.updateTable("orders").set({ updated_at: now }).where("id", "=", id).execute();
  }
  return 0;
}

/**
 * Keeps a status change for the timeline. "Ordered" is told by the order date; an import's
 * statuses are old news without a time and are left out.
 */
async function recordStatus(
  trx: Trx,
  env: OrderEnv,
  orderId: string,
  before: string | null,
  after: string | null,
): Promise<void> {
  const imported = (env.importedAt ?? null) !== null;
  if (after === null || after === before || after === "ordered" || imported) {
    return;
  }
  await recordTimeline(trx, {
    order_id: orderId,
    at: isoNow(env.clock),
    kind: "order",
    value: after,
  });
}

/** Stores a run's order reports; returns how many live events fired. */
export async function applyOrders(
  trx: Trx,
  env: OrderEnv,
  connectionId: string,
  reports: readonly OrderSnapshot[],
): Promise<number> {
  let events = 0;
  for (const report of reports) {
    events += await applyOrder(trx, env, connectionId, report);
  }
  return events;
}

/**
 * Marks an order refunded when the money came back without a return to file it under (a
 * cancelled order, a digital purchase).
 */
export async function markRefunded(trx: Trx, env: OrderEnv, orderId: string): Promise<void> {
  const row = await trx
    .selectFrom("orders")
    .selectAll()
    .where("id", "=", orderId)
    .executeTakeFirst();
  if (row?.deleted_at !== null) return;
  const status = nextReportedStatus(asReportedOrderStatus(row.status), "refunded");
  if (status === row.status) return;
  await env.updates.order(orderId);
  await recordStatus(trx, env, orderId, row.status, status);
  await trx
    .updateTable("orders")
    .set({ status, updated_at: isoNow(env.clock) })
    .where("id", "=", orderId)
    .execute();
}
