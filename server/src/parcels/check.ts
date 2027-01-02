import type { Parcel } from "../domain/parcel.js";
import { providerIsOff } from "../engine/providers-off.js";
import { RUNNABLE_STATES } from "../engine/scheduler.js";
import type { Services } from "../services.js";

interface Checked {
  readonly checking: string[];
  readonly waiting: string[];
}

type CheckServices = Pick<Services, "db" | "clock" | "connections" | "scheduler" | "live">;

/**
 * Runs every connection that reports the parcel or one of its orders, and has the courier map read
 * again. Inboxes are left out: they hear of new emails by themselves. Asked by hand, every source
 * the owner did not untick really asks now (`ask_now`, migration 0054): even one that missed the
 * parcel and is held back for a while (decision record 0008), one that ran a moment ago, and one
 * whose provider asked the number recently. Only a carrier's own pause (a 429) still makes it wait.
 * An unticked one is not asked.
 */
export async function checkParcel(services: CheckServices, parcel: Parcel): Promise<Checked> {
  const { db } = services;
  const orderIds = parcel.orders.map((order) => order.id);
  await db
    .updateTable("parcel_connections")
    .set({ ask_now: 1 })
    .where("parcel_id", "=", parcel.id)
    .where("ignored", "=", 0)
    .execute();
  const connections = await db
    .selectFrom("connections")
    .select(["id", "label", "last_run_at"])
    .where("state", "in", RUNNABLE_STATES)
    .where("kind", "!=", "mail")
    // Switched off, it is not asked, so it is not named either; `ask_now` waits for it.
    .where((eb) => eb.not(providerIsOff))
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
  const result: Checked = { checking: [], waiting: [] };
  for (const { id, label } of connections) {
    const { deferredUntil } = await services.connections.requestRun(id);
    (deferredUntil === null ? result.checking : result.waiting).push(label);
  }
  services.live.recheck(parcel.id);
  services.scheduler.wake();
  return result;
}

/** What asking one source of a parcel did. */
export type AskSource =
  | { readonly kind: "asked"; readonly deferredUntil: string | null }
  | { readonly kind: "no_such_source" | "not_tracking" | "ignored" };

/**
 * A source's "ask now": the one tracking source asks about the parcel on a run started now,
 * whatever its own cooldowns say (`ask_now`); a carrier's pause (a 429) still makes it wait until
 * `deferredUntil`. An unticked source is not asked.
 */
export async function askSource(
  services: Pick<Services, "db" | "connections" | "scheduler">,
  parcelId: string,
  connectionId: string,
): Promise<AskSource> {
  const { db } = services;
  const link = await db
    .selectFrom("parcel_connections")
    .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
    .select(["connections.kind", "parcel_connections.ignored"])
    .where("parcel_connections.parcel_id", "=", parcelId)
    .where("parcel_connections.connection_id", "=", connectionId)
    .executeTakeFirst();
  if (link === undefined) return { kind: "no_such_source" };
  if (link.kind !== "tracking") return { kind: "not_tracking" };
  if (link.ignored === 1) return { kind: "ignored" };
  await db
    .updateTable("parcel_connections")
    .set({ ask_now: 1 })
    .where("parcel_id", "=", parcelId)
    .where("connection_id", "=", connectionId)
    .execute();
  const { deferredUntil } = await services.connections.requestRun(connectionId);
  services.scheduler.wake();
  return { kind: "asked", deferredUntil };
}
