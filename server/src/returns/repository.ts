import type { ExpressionBuilder, Kysely, Transaction } from "kysely";
import type { Database } from "../db/schema.js";
import { returnVisible } from "../db/visibility.js";
import {
  asReturnStatus,
  dropOffOptionSchema,
  presentedStatus,
  type DropOffOption,
  type Return,
} from "../domain/return.js";
import { localParts } from "../engine/tz.js";

type Db = Kysely<Database> | Transaction<Database>;

export interface ReturnQuery {
  readonly ids?: readonly string[];
  readonly orderIds?: readonly string[];
  /** Only returns whose return-by day is in this range, both ends included (`YYYY-MM-DD`). */
  readonly returnBy?: { readonly from: string; readonly to: string };
  /** `open` or `closed` as the list shows them (`expired` is read off `today`); all without. */
  readonly view?: "open" | "closed";
  /** A page of the list, newest first (AU-1-27). */
  readonly page?: { readonly limit: number; readonly offset: number };
}

/** Stored statuses that close a return; `expired` is derived (`presentedStatus`). */
const CLOSING_STATUSES = ["refunded", "rejected", "cancelled"];
/** Stored statuses still waiting for the drop-off (`awaitingDropOff`). */
const AWAITING_STATUSES = ["requested", "label_created"];

/** The server's local day, `YYYY-MM-DD`: what return-by dates are compared with. */
export function localDay(now: Date, timeZone: string): string {
  const { year, month, day } = localParts(now, timeZone);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The stored drop-off list; anything malformed reads as no options rather than failing a read. */
function parseDropOff(value: string): DropOffOption[] {
  try {
    const parsed = dropOffOptionSchema.array().safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/**
 * Returns as the API shows them, newest first, only those that show (their order shows and not
 * every connection they came from is disabled). `today` decides which ones read `expired`.
 */
export async function loadReturns(db: Db, query: ReturnQuery, today: string): Promise<Return[]> {
  if (query.ids?.length === 0 || query.orderIds?.length === 0) return [];
  let select = db
    .selectFrom("returns")
    .innerJoin("orders", "orders.id", "returns.order_id")
    .selectAll("returns")
    .select(["orders.shop", "orders.order_number"])
    .where(returnVisible);
  if (query.ids !== undefined) select = select.where("returns.id", "in", query.ids);
  if (query.orderIds !== undefined) select = select.where("returns.order_id", "in", query.orderIds);
  if (query.view !== undefined) {
    const closed = (eb: ExpressionBuilder<Database, "returns" | "orders">) =>
      eb.or([
        eb("returns.status", "in", CLOSING_STATUSES),
        eb.and([
          eb("returns.status", "in", AWAITING_STATUSES),
          eb("returns.return_by", "is not", null),
          eb("returns.return_by", "<", today),
        ]),
      ]);
    select = select.where((eb) => (query.view === "closed" ? closed(eb) : eb.not(closed(eb))));
  }
  if (query.returnBy !== undefined) {
    select = select
      .where("returns.return_by", ">=", query.returnBy.from)
      .where("returns.return_by", "<=", query.returnBy.to);
  }
  select = select.orderBy("returns.created_at", "desc").orderBy("returns.id");
  if (query.page !== undefined) select = select.limit(query.page.limit).offset(query.page.offset);
  const rows = await select.execute();
  if (rows.length === 0) return [];
  const items = await db
    .selectFrom("return_items")
    .leftJoin("order_items", "order_items.id", "return_items.order_item_id")
    .select(["return_items.return_id", "return_items.title", "order_items.position"])
    .where(
      "return_items.return_id",
      "in",
      rows.map((row) => row.id),
    )
    .orderBy("return_items.return_id")
    .orderBy("return_items.position")
    .execute();
  // Grouped once, not filtered per return (AU-1-27).
  const itemsOf = new Map<string, { title: string; order_item_position: number | null }[]>();
  for (const item of items) {
    const list = itemsOf.get(item.return_id) ?? [];
    list.push({ title: item.title, order_item_position: item.position ?? null });
    itemsOf.set(item.return_id, list);
  }
  return rows.map((row) => ({
    id: row.id,
    order_id: row.order_id,
    shop: row.shop,
    order_number: row.order_number,
    status: presentedStatus(asReturnStatus(row.status) ?? "requested", row.return_by, today),
    reason: row.reason,
    return_by: row.return_by,
    drop_off: parseDropOff(row.drop_off),
    cost:
      row.cost_free === null
        ? null
        : { free: row.cost_free === 1, amount: row.cost_amount, currency: row.cost_currency },
    label_url: row.label_url,
    carrier: row.carrier,
    tracking_number: row.tracking_number,
    parcel_id: row.parcel_id,
    refund:
      row.refund_status === null
        ? null
        : { amount: row.refund_amount, currency: row.refund_currency, status: row.refund_status },
    items: itemsOf.get(row.id) ?? [],
    created_at: row.created_at,
    updated_at: row.updated_at,
  }));
}
