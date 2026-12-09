import { sql, type Kysely } from "kysely";

/**
 * `orders.url`: the order's page on the shop's site, as the shop's provider reports it with the
 * order (`ParcelSnapshot.order.url`, `OrderSnapshot.order.url`).
 *
 * Amazon orders stored before get theirs from the storefront of the Amazon connection that
 * reported them (its `storefront` setting, a domain such as `amazon.de`): through
 * `order_connections`, else through a parcel of the order. The next run reports the same address.
 * An order no Amazon connection reported keeps none.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("orders").addColumn("url", "text").execute();
  const storefront = sql`json_extract(connections.config, '$.storefront')`;
  const amazon = sql`connections.provider = 'amazon' and json_valid(connections.config)
    and ${storefront} glob 'amazon.[a-z]*' and ${storefront} not glob '*[^a-z.]*'`;
  await sql`
    update orders set url = 'https://www.' || coalesce(
      (select ${storefront} from order_connections
        join connections on connections.id = order_connections.connection_id
        where order_connections.order_id = orders.id and ${amazon}
        order by connections.id limit 1),
      (select ${storefront} from order_parcels
        join parcel_connections on parcel_connections.parcel_id = order_parcels.parcel_id
        join connections on connections.id = parcel_connections.connection_id
        where order_parcels.order_id = orders.id and ${amazon}
        order by connections.id limit 1)
    ) || '/your-orders/order-details?orderID=' || orders.order_number
    where orders.shop = 'amazon' and orders.url is null
      and orders.order_number not glob '*[^0-9A-Za-z-]*'
  `.execute(db);
}
