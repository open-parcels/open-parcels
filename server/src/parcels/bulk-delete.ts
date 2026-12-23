import type { Kysely } from "kysely";
import type { Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import { removeOrphanedAutoConnections } from "../engine/connections.js";
import { parcelsOfOrder } from "../engine/order-parcels.js";
import { appendEvent } from "../events/bus.js";
import { parcelEventPayload } from "../events/payload.js";
import { ParcelRepository, type Presentation } from "./repository.js";

/**
 * Deletes these parcels with their history, items and links inside the caller's transaction,
 * firing `parcel.deleted` for each, and removes keyless tracking connections left without parcels.
 * Returns how many were deleted.
 */
/** Parcels read and deleted at once; within SQLite's limit on bound values. */
const CHUNK = 200;

export async function deleteParcels(
  trx: Kysely<Database>,
  clock: Clock,
  presentation: Presentation,
  ids: readonly string[],
  keepConnection?: string,
): Promise<number> {
  const repository = new ParcelRepository(trx, presentation);
  const linked = new Set<string>();
  let deleted = 0;
  // Read a chunk at a time without history (AU-1-78): one parcel at a time took about eleven
  // queries each, all inside the write transaction.
  for (let start = 0; start < ids.length; start += CHUNK) {
    const chunk = ids.slice(start, start + CHUNK);
    const parcels = await repository.byIds(chunk);
    if (parcels.size === 0) continue;
    for (const parcel of parcels.values()) {
      for (const link of parcel.connections) linked.add(link.connection_id);
    }
    await trx
      .deleteFrom("parcels")
      .where("id", "in", [...parcels.keys()])
      .execute();
    for (const id of chunk) {
      const parcel = parcels.get(id);
      if (parcel === undefined) continue;
      await appendEvent(trx, clock, {
        type: "parcel.deleted",
        parcelId: id,
        payload: parcelEventPayload(parcel),
      });
      deleted += 1;
    }
  }
  if (keepConnection !== undefined) linked.delete(keepConnection);
  await removeOrphanedAutoConnections(trx, clock, [...linked]);
  return deleted;
}

/**
 * Deletes these orders outright (no tombstone, so a connection may list them again) with their
 * items, firing `order.deleted` for each. Their parcels stay, without an order.
 */
export async function deleteOrders(
  trx: Kysely<Database>,
  clock: Clock,
  ids: readonly string[],
): Promise<number> {
  for (const id of ids) {
    const parcelIds = await parcelsOfOrder(trx, id);
    await trx.deleteFrom("orders").where("id", "=", id).execute();
    await appendEvent(trx, clock, {
      type: "order.deleted",
      parcelId: null,
      payload: { id, parcel_ids: parcelIds },
    });
  }
  return ids.length;
}
