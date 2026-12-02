import { sql, type Kysely } from "kysely";

/**
 * The carrier's proof-of-delivery photo: its address as first reported (an expiring presigned
 * link is fine, the picture is downloaded into the delivery-photo cache right away). The bytes
 * stay out of the database. Also merges order lines stored twice (see below).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("parcels").addColumn("delivery_photo_ref", "text").execute();
  // OP-115: every postcode-keyed provider calls the field `postalCode`; Mondial Relay's was
  // `postcode`.
  await sql`
    update connections
    set config = json_set(json_remove(config, '$.postcode'), '$.postalCode',
      json_extract(config, '$.postcode'))
    where provider = 'mondial_relay' and json_extract(config, '$.postcode') is not null
  `.execute(db);
  // Order lines stored twice: once by title, and again once the shop added its own id (Amazon,
  // when the line shipped). The line with the id stays, keeping a parcel link the other had.
  await sql`
    update order_items set parcel_id = (
      select twin.parcel_id from order_items twin
      where twin.order_id = order_items.order_id and twin.title = order_items.title
        and twin.external_id is null and twin.parcel_id is not null
    )
    where external_id is not null and parcel_id is null
  `.execute(db);
  await sql`
    update return_items set order_item_id = (
      select keep.id from order_items gone join order_items keep
        on keep.order_id = gone.order_id and keep.title = gone.title and keep.external_id is not null
      where gone.id = return_items.order_item_id
    )
    where order_item_id in (
      select gone.id from order_items gone where gone.external_id is null and exists (
        select 1 from order_items keep where keep.order_id = gone.order_id
          and keep.title = gone.title and keep.external_id is not null
      )
    )
  `.execute(db);
  await sql`
    delete from order_items where external_id is null and exists (
      select 1 from order_items keep where keep.order_id = order_items.order_id
        and keep.title = order_items.title and keep.external_id is not null
    )
  `.execute(db);
}
