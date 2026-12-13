import type { Parcel } from "../domain/parcel.js";
import { RUNNABLE_STATES } from "../engine/scheduler.js";
import type { Services } from "../services.js";

/** A connection asked this recently has nothing newer to say; asking more often annoys carriers. */
const RECENT_MS = 60_000;

interface Checked {
  readonly checking: string[];
  readonly recent: string[];
  readonly waiting: string[];
}

/**
 * Runs every connection that reports the parcel or one of its orders, and has the courier map read
 * again. Inboxes are left out: they hear of new emails by themselves. Asked by hand, every source
 * the owner did not untick asks now, even one that missed the parcel and is held back for a while
 * (decision record 0008); an unticked one is not asked.
 */
export async function checkParcel(
  services: Pick<Services, "db" | "clock" | "connections" | "scheduler" | "live">,
  parcel: Parcel,
): Promise<Checked> {
  const { db } = services;
  const orderIds = parcel.orders.map((order) => order.id);
  await db
    .updateTable("parcel_connections")
    .set({ next_ask_at: null })
    .where("parcel_id", "=", parcel.id)
    .where("ignored", "=", 0)
    .where("next_ask_at", "is not", null)
    .execute();
  const connections = await db
    .selectFrom("connections")
    .select(["id", "label", "last_run_at"])
    .where("state", "in", RUNNABLE_STATES)
    .where("kind", "!=", "mail")
    .where((eb) =>
      eb.or([
        eb(
          "id",
          "in",
          eb
            .selectFrom("parcel_connections")
            .select("connection_id")
            .where("parcel_id", "=", parcel.id)
            .where("ignored", "=", 0),
        ),
        ...(orderIds.length === 0
          ? []
          : [
              eb(
                "id",
                "in",
                eb
                  .selectFrom("order_connections")
                  .select("connection_id")
                  .where("order_id", "in", orderIds),
              ),
            ]),
      ]),
    )
    .orderBy("label")
    .execute();
  const result: Checked = { checking: [], recent: [], waiting: [] };
  const recently = services.clock.now().getTime() - RECENT_MS;
  for (const { id, label, last_run_at: lastRun } of connections) {
    if (lastRun !== null && Date.parse(lastRun) > recently) {
      result.recent.push(label);
      continue;
    }
    const { deferredUntil } = await services.connections.requestRun(id);
    (deferredUntil === null ? result.checking : result.waiting).push(label);
  }
  services.live.recheck(parcel.id);
  services.scheduler.wake();
  return result;
}
