import { sql, type Compilable, type Kysely, type RawBuilder } from "kysely";
import type { Database } from "../db/schema.js";
import { orderVisible, parcelVisible } from "../db/visibility.js";
import { PARCELLESS_ARCHIVE_DAYS, type OrderView } from "../domain/order-lifecycle.js";
import { likePattern } from "../parcels/list-query.js";

/** The columns the order list can be sorted by; `-` before one sorts it descending. */
export const ORDER_SORT_KEYS = ["placed", "name", "status", "total", "return_until"] as const;
export type OrderSortKey = (typeof ORDER_SORT_KEYS)[number];

export interface OrderPage {
  readonly view: OrderView;
  readonly limit: number;
  readonly offset: number;
  /** Newest placed first when not given. */
  readonly sort?: { readonly key: OrderSortKey; readonly desc: boolean };
  /** Words to find in the order number, the label or an item's title. */
  readonly search?: string;
}

/** When the order was placed; the `orders_placed_desc` index (migration 0034) holds this order. */
const PLACED = sql`coalesce(orders.placed_at, orders.created_at)`;

/**
 * The order's name as the list shows it: its label, else its first line's title, else its number.
 * The shop's name is left out, as the list shows it on its own line.
 */
const NAME_KEY = sql`coalesce(orders.label, (select order_items.title from order_items
  where order_items.order_id = orders.id and trim(order_items.title) != ''
  order by order_items.position limit 1), orders.order_number) collate nocase`;

/**
 * The total as `toOrder` shows it: the one an email stated, else the sum of the priced lines
 * while they share one currency (`orderTotal`). Amounts in different currencies compare as numbers.
 */
const TOTAL_KEY = sql`(case when orders.total_amount is not null
  and orders.total_currency is not null then orders.total_amount
  else (select case when count(distinct order_items.currency) = 1
    then sum(round(order_items.price * 100) * coalesce(order_items.quantity, 1)) / 100.0 end
    from order_items where order_items.order_id = orders.id
    and order_items.price is not null and order_items.currency is not null) end)`;

function sortKey(key: OrderSortKey, status: RawBuilder<string>): RawBuilder<unknown> {
  switch (key) {
    case "placed":
      return PLACED;
    case "name":
      return NAME_KEY;
    case "status":
      // The order an order goes through its statuses, then the ones it ends in.
      return sql`case (${status}) when 'ordered' then 0
        when 'partly_shipped' then 1 when 'shipped' then 2 when 'partly_delivered' then 3
        when 'delivered' then 4 when 'problem' then 5 when 'cancelled' then 6 else 7 end`;
    case "total":
      return TOTAL_KEY;
    case "return_until":
      return sql`orders.return_until`;
  }
}

/** The order page's query: one more id than the page holds, so the caller knows whether more follow. */
export type OrderPageQuery = Compilable<{ id: string }> & {
  execute(): Promise<{ id: string }[]>;
};

/**
 * The order list's page in one SQL query: each order's status and whether it is archived, derived
 * from its visible parcels exactly as `orderStatus` and `orderArchivedAt` derive them
 * (`order-lifecycle.ts`; a test holds the two to the same answers), then filtered by view, sorted
 * newest first and paged. Nothing is stored, so it cannot drift from the parcels; the database
 * reads the parcels' states once per request instead of handing every order to JavaScript.
 * Another sort comes first when asked for; orders without a value for it come last either way,
 * and ties stay newest first, then by id, so pages never repeat or skip an order.
 */
export function orderPageQuery(db: Kysely<Database>, page: OrderPage, now: Date): OrderPageQuery {
  // The parcels' effective states: a manual status wins over the carrier's (`effectiveStatus`).
  const status = sql<string>`coalesce(parcels.manual_status, parcels.status)`;
  const delivered = sql<number>`(case when parcels.manual_status is null then parcels.delivered
    else parcels.manual_status = 'delivered' end)`;
  const parcels = db
    .selectFrom("parcels")
    .innerJoin("order_parcels", "order_parcels.parcel_id", "parcels.id")
    .where(parcelVisible)
    .select([
      "order_parcels.order_id",
      sql<number>`count(*)`.as("total"),
      sql<number>`sum(${delivered})`.as("delivered"),
      sql<number>`sum(${status} not in ('registered', 'unknown'))`.as("shipped"),
      sql<number>`sum(not ${delivered} and ${status} in ('problem', 'returning'))`.as("trouble"),
      sql<number>`sum(parcels.archived_at is null)`.as("unarchived"),
    ])
    .groupBy("order_parcels.order_id");

  const total = sql<number>`coalesce(p.total, 0)`;
  const derived: RawBuilder<string> = sql`case
    when orders.status = 'refunded' then 'refunded'
    when orders.status = 'cancelled' and coalesce(p.delivered, 0) = 0 then 'cancelled'
    when ${total} = 0 then
      case when orders.status in ('shipped', 'delivered') then orders.status else 'ordered' end
    when p.trouble > 0 then 'problem'
    when p.delivered = p.total then 'delivered'
    when p.delivered > 0 then 'partly_delivered'
    when p.shipped = p.total then 'shipped'
    when p.shipped > 0 then 'partly_shipped'
    else 'ordered' end`;
  const parcellessDue = new Date(
    now.getTime() - PARCELLESS_ARCHIVE_DAYS * 86_400_000,
  ).toISOString();
  const archived: RawBuilder<number> = sql`case
    when orders.archive_mode = 'archived' then orders.archived_at is not null
    when orders.archive_mode = 'kept' then 0
    when (${derived}) in ('cancelled', 'refunded') then 1
    when ${total} = 0 then coalesce(orders.placed_at, orders.created_at) <= ${parcellessDue}
    else p.unarchived = 0 end`;

  let query = db
    .selectFrom("orders")
    .leftJoin(parcels.as("p"), "p.order_id", "orders.id")
    .where("orders.deleted_at", "is", null)
    .where(orderVisible)
    .where(() => inView(page.view, derived, archived))
    .where(() => matches(page.search ?? ""))
    .select("orders.id");
  const sort = page.sort ?? { key: "placed", desc: true };
  if (sort.key !== "placed") {
    const key = sortKey(sort.key, derived);
    query = query.orderBy(sql`${key} is null`).orderBy(key, sort.desc ? "desc" : "asc");
  }
  return query
    .orderBy(PLACED, sort.key === "placed" && !sort.desc ? "asc" : "desc")
    .orderBy("orders.id")
    .limit(page.limit + 1)
    .offset(page.offset);
}

export async function orderPage(
  db: Kysely<Database>,
  page: OrderPage,
  now: Date,
): Promise<{ readonly ids: string[]; readonly more: boolean }> {
  const rows = await orderPageQuery(db, page, now).execute();
  return {
    ids: rows.slice(0, page.limit).map((row) => row.id),
    more: rows.length > page.limit,
  };
}

/**
 * Every word of the search appears in the order number, the label or an item's title (SQLite's
 * LIKE ignores ASCII case), as the parcel list searches.
 */
function matches(search: string): RawBuilder<boolean> {
  const words = search
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) return sql<boolean>`1`;
  const conditions = words.map((word) => {
    const pattern = likePattern(word);
    const like = (column: RawBuilder<unknown>) =>
      sql<boolean>`${column} like ${pattern} escape '\\'`;
    return sql<boolean>`(${like(sql`orders.order_number`)} or ${like(sql`orders.label`)}
      or exists (select 1 from order_items where order_items.order_id = orders.id
        and ${like(sql`order_items.title`)}))`;
  });
  return sql<boolean>`(${sql.join(conditions, sql` and `)})`;
}

/** `inView` of `order-lifecycle.ts` as a condition. */
function inView(
  view: OrderView,
  status: RawBuilder<string>,
  archived: RawBuilder<number>,
): RawBuilder<boolean> {
  switch (view) {
    case "all":
      return sql<boolean>`1`;
    case "archived":
      return sql<boolean>`(${archived}) = 1`;
    case "delivered":
      return sql<boolean>`(${archived}) = 0 and (${status}) = 'delivered'`;
    case "open":
      return sql<boolean>`(${archived}) = 0 and (${status}) != 'delivered'`;
  }
}
