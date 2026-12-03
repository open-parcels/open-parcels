import type { Kysely } from "kysely";
import type { Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import type { Order } from "../domain/order-lifecycle.js";
import type { Parcel } from "../domain/parcel.js";
import { appendEvent } from "./bus.js";
import { parcelEventPayload } from "./payload.js";

/**
 * `parcel.updated` and `order.updated`: one event for anything that changed about a parcel or
 * order, naming what. Every kind of news is in them, so whoever wants to hear of everything listens
 * to these two; the events about one kind (`parcel.status_changed`, …) come beside them.
 */

type Value = string | number | boolean | null;
export type Changes = Readonly<Record<string, { readonly old: Value; readonly new: Value }>>;

/** What counts as news about a parcel. Lists are counted: their texts are in the parcel itself. */
function parcelFacts(parcel: Parcel): Record<string, Value> {
  const scan = parcel.history.reduce<Parcel["history"][number] | null>(
    (latest, event) => (latest === null || event.timestamp > latest.timestamp ? event : latest),
    null,
  );
  return {
    status: parcel.status,
    raw_status: parcel.raw_status,
    scan: scan?.raw_status ?? null,
    scan_at: scan?.timestamp ?? null,
    scan_location: scan?.location ?? null,
    expected_from: parcel.expected_from,
    expected_to: parcel.expected_to,
    pickup_point: parcel.pickup_point,
    delivered_at: parcel.delivered_at,
    delivery_photo: parcel.delivery_photo,
    tracking_number: parcel.tracking_number,
    items: parcel.items.length,
    orders: parcel.orders.length,
  };
}

function orderFacts(order: Order): Record<string, Value> {
  return {
    status: order.status,
    total: order.total === null ? null : `${String(order.total.amount)} ${order.total.currency}`,
    items: order.items.length,
    parcels: order.parcels.length,
    delivered_parcels: order.parcels.filter((parcel) => parcel.delivered).length,
    returns: order.returns.length,
  };
}

function difference(before: Record<string, Value>, after: Record<string, Value>): Changes {
  return Object.fromEntries(
    Object.keys(after)
      .filter((key) => before[key] !== after[key])
      .map((key) => [key, { old: before[key] ?? null, new: after[key] ?? null }]),
  );
}

export async function announceParcelUpdate(
  db: Kysely<Database>,
  clock: Clock,
  parcel: Parcel,
  changes: Changes,
): Promise<void> {
  await appendEvent(db, clock, {
    type: "parcel.updated",
    parcelId: parcel.id,
    payload: parcelEventPayload(parcel, { changes }),
  });
}

interface Views {
  /** False while an import stores history: nothing of it is news, so nothing is compared. */
  readonly news: boolean;
  readonly clock: Clock;
  readonly parcel: (id: string) => Promise<Parcel | undefined>;
  readonly order: (id: string) => Promise<Order | undefined>;
}

/**
 * Compares the parcels and orders a connection run touches before and after it, so each is
 * announced once however many reports it was in. `parcel` and `order` are called before the first
 * write to that row.
 */
export class UpdateLog {
  readonly #parcels = new Map<string, Record<string, Value>>();
  readonly #orders = new Map<string, Record<string, Value>>();
  readonly #started = new Set<string>();

  constructor(
    private readonly db: Kysely<Database>,
    private readonly views: Views,
  ) {}

  async parcel(id: string): Promise<void> {
    if (!this.views.news || this.#parcels.has(id) || this.#started.has(id)) return;
    const parcel = await this.views.parcel(id);
    if (parcel === undefined) return;
    this.#parcels.set(id, parcelFacts(parcel));
    for (const order of parcel.orders) await this.order(order.id);
  }

  async order(id: string): Promise<void> {
    if (!this.views.news || this.#orders.has(id) || this.#started.has(id)) return;
    const order = await this.views.order(id);
    if (order !== undefined) this.#orders.set(id, orderFacts(order));
  }

  /** A parcel or order this run started: its first event already says so. */
  started(id: string): void {
    this.#started.add(id);
  }

  /** Fires an event for each parcel and order that reads differently now; returns how many. */
  async announce(): Promise<number> {
    let events = 0;
    for (const [id, before] of this.#parcels) {
      const parcel = await this.views.parcel(id);
      if (parcel === undefined) continue;
      const changes = difference(before, parcelFacts(parcel));
      if (Object.keys(changes).length === 0) continue;
      await announceParcelUpdate(this.db, this.views.clock, parcel, changes);
      events += 1;
    }
    for (const [id, before] of this.#orders) {
      const order = await this.views.order(id);
      if (order === undefined) continue;
      const changes = difference(before, orderFacts(order));
      if (Object.keys(changes).length === 0) continue;
      await appendEvent(this.db, this.views.clock, {
        type: "order.updated",
        parcelId: null,
        payload: { ...order, parcels: [], changes },
      });
      events += 1;
    }
    return events;
  }
}
