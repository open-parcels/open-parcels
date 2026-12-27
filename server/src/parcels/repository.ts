import type { Kysely, Selectable } from "kysely";
import type { Database, OrderItemTable, ParcelRow } from "../db/schema.js";
import { parcelVisible } from "../db/visibility.js";
import { parcelPageQuery, type ParcelFilter } from "./list-query.js";
import {
  effectiveDelivered,
  effectiveStatus,
  parseStatus,
  statusOrUnknown,
  type HistoryEntry,
  type Item,
  type OrderItem,
  type ParcelLabelMode,
  type Live,
  type Parcel,
} from "../domain/parcel.js";
import { expectedDays } from "./expected-days.js";
import { transportOf, type Transport } from "./transport.js";
import { distanceKm, type Point } from "../geo/route-choice.js";
import { rulesTrackingUrl } from "../provider/rules.js";
import { findParcelByNumber } from "../engine/identity.js";
import { pickLead, type LeadCandidate } from "../engine/source-answers.js";

export function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = groups.get(id);
    if (list === undefined) {
      groups.set(id, [row]);
    } else {
      list.push(row);
    }
  }
  return groups;
}

/** An item of a parcel's own list, with the order it came from. */
interface OwnItem {
  readonly orderId: string | null;
  readonly item: Item;
}

interface Related {
  history: Map<string, HistoryEntry[]>;
  items: Map<string, OwnItem[]>;
  live: Map<string, Live>;
  connections: Map<string, Parcel["connections"]>;
  /** Each parcel's orders, oldest first. */
  orders: Map<string, OrderInfo[]>;
  listedBy: Map<string, Set<string>>;
  places: Map<string, Parcel["location"]>;
  /** How each parcel travels, from its scans' texts. */
  transports: Map<string, Transport>;
}

/** A courier position held in memory by the live tracker. */
export interface LivePosition {
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly accuracy: number | null;
  readonly positionAt: string | null;
  /** km/h over the last positions; null when not known. */
  readonly speedKmh: number | null;
}

/** The stored live state with the courier's position from memory laid over it. */
function liveOf(
  row: Pick<
    Selectable<Database["live_state"]>,
    "state" | "stops_away" | "stops_more" | "position_at" | "message" | "updated_at"
  >,
  position: LivePosition | undefined,
): Live {
  return {
    state: row.state,
    stops_away: row.stops_away,
    stops_more: row.stops_more === 1,
    latitude: position?.latitude ?? null,
    longitude: position?.longitude ?? null,
    accuracy: position?.accuracy ?? null,
    position_at: position?.positionAt ?? row.position_at,
    speed_kmh: position?.speedKmh ?? null,
    message: row.message,
    updated_at: row.updated_at,
  };
}

/**
 * How stored data is presented to clients and events: courier positions come from memory (they
 * are never stored), and remote pictures are replaced by the server's image-proxy address.
 */
export interface Presentation {
  position(parcelId: string): LivePosition | undefined;
  imagePath(remote: string | null): string | null;
  /** The "Default parcel label" setting: how a parcel without a label is named. */
  labelMode(): ParcelLabelMode;
  /** The server's time zone, in which `expected_days` are local days. */
  readonly timeZone: string;
  /** A provider's display name from its manifest ("Amazon"), or the id when none is installed. */
  providerName(id: string): string;
  /** The home location, for how far places are from it; null without one. */
  home(): Point | null;
}

export const RAW_PRESENTATION: Presentation = {
  position: () => undefined,
  imagePath: (remote) => remote,
  labelMode: () => "tracking_number",
  timeZone: "UTC",
  providerName: (id) => id,
  home: () => null,
};

/** Kilometres from home, rounded to metres; null without a home. */
export function homeKm(home: Point | null, point: Point): number | null {
  return home === null ? null : Math.round(distanceKm(home, point) * 1000) / 1000;
}

/** Item names joined, for the "Item names" label mode: at most this many characters. */
const ITEM_LABEL_MAX = 100;

/** A parcel's name: its label, else its item names (in that mode), else the tracking code. */
function displayName(
  label: string | null,
  trackingNumber: string,
  items: readonly { readonly title: string }[],
  mode: ParcelLabelMode,
): string {
  if (label !== null) return label;
  if (mode === "items" && items.length > 0) {
    const names = items.map((item) => item.title.trim()).filter((title) => title !== "");
    const joined = names.join(", ");
    if (joined !== "") {
      return joined.length <= ITEM_LABEL_MAX
        ? joined
        : `${joined.slice(0, ITEM_LABEL_MAX - 1).trimEnd()}…`;
    }
  }
  return trackingNumber;
}

type OrderItemRow = Selectable<OrderItemTable>;

interface OrderInfo {
  readonly id: string;
  readonly shop: string;
  readonly order_number: string;
  readonly items: OrderItem[];
  readonly parcels: number;
}

const ON_THE_ROAD = new Set(["en_route", "next_stop"]);

/**
 * The one answer to "where is the parcel now", for every client: the courier while a live
 * session shows one, else the newest scan with coordinates, else unknown.
 */
function currentLocation(
  live: Live | null,
  lastScan: Parcel["location"],
  home: Point | null,
): Parcel["location"] {
  if (
    live !== null &&
    ON_THE_ROAD.has(live.state) &&
    live.latitude !== null &&
    live.longitude !== null
  ) {
    return {
      latitude: live.latitude,
      longitude: live.longitude,
      source: "courier",
      precision: "exact",
      name: null,
      address: null,
      at: live.position_at,
      home_km: homeKm(home, { latitude: live.latitude, longitude: live.longitude }),
    };
  }
  return lastScan;
}

/** A pictured item of one of an order's parcels. */
interface OrderPicture {
  readonly order_id: string | null;
  readonly parcel_id: string;
  readonly title: string;
  readonly image_ref: string | null;
}

/**
 * The picture of a line without one: the same item in its own parcel first, else in any of the
 * order's parcels (the order page's rule, `pictureFromParcels`).
 */
function linePicture(line: OrderItemRow, pictures: readonly OrderPicture[]): string | null {
  const same = pictures.filter((p) => p.order_id === line.order_id && p.title === line.title);
  return (same.find((p) => p.parcel_id === line.parcel_id) ?? same[0])?.image_ref ?? null;
}

/** Orders with their lines and how many parcels they have. */
function buildOrders(
  orders: readonly { id: string; shop: string; order_number: string }[],
  lines: readonly OrderItemRow[],
  sizes: readonly { order_id: string; count: number }[],
  pictures: readonly OrderPicture[],
  imagePath: (ref: string | null) => string | null,
): Map<string, OrderInfo> {
  const linesByOrder = groupBy(lines, (line) => line.order_id);
  const counts = new Map(sizes.map((size) => [size.order_id, size.count]));
  return new Map(
    orders.map((order) => [
      order.id,
      {
        id: order.id,
        shop: order.shop,
        order_number: order.order_number,
        parcels: counts.get(order.id) ?? 0,
        items: (linesByOrder.get(order.id) ?? []).map((line) => ({
          title: line.title,
          image_url: imagePath(line.image_ref ?? linePicture(line, pictures)),
          url: line.url,
          quantity: line.quantity,
          price: line.price,
          currency: line.currency,
          parcel_id: line.parcel_id,
        })),
      },
    ]),
  );
}

/**
 * What one order has in a parcel, when the parcel's own list has nothing from it: the order's lines
 * linked to the parcel; else, for an order with only this parcel, every line.
 */
function linesIn(parcelId: string, order: OrderInfo): Item[] {
  const linked = order.items.filter((line) => line.parcel_id === parcelId);
  const lines = linked.length > 0 || order.parcels !== 1 ? linked : order.items;
  return lines.map((line) => ({
    title: line.title,
    image_url: line.image_url,
    url: line.url,
    quantity: line.quantity,
    price: line.price,
    currency: line.currency,
  }));
}

/** What is in a parcel, order by order; items no order is known for come last. */
function itemsOf(parcelId: string, own: readonly OwnItem[], orders: readonly OrderInfo[]): Item[] {
  const unfiled = own.filter((entry) => !orders.some((order) => order.id === entry.orderId));
  const perOrder = orders.flatMap((order) => {
    const listed = own.filter((entry) => entry.orderId === order.id);
    if (listed.length > 0) return listed.map((entry) => entry.item);
    // One order and a plain list of titles (an email's): the list is that order's.
    return orders.length === 1 && unfiled.length > 0 ? [] : linesIn(parcelId, order);
  });
  return [...perOrder, ...unfiled.map((entry) => entry.item)];
}

/** A parcel's links as clients see them, its sources with their answers and which one leads. */
/**
 * When a ticked tracking source asks about the parcel next: its connection's next run, or later
 * while the link is held back after misses (unless it was asked to ask now). Null otherwise.
 */
function nextAskAt(link: {
  readonly kind: string;
  readonly ignored: number;
  readonly ask_now: number;
  readonly next_ask_at: string | null;
  readonly next_run_at: string | null;
}): string | null {
  if (link.kind !== "tracking" || link.ignored === 1 || link.next_run_at === null) return null;
  if (link.ask_now === 1 || link.next_ask_at === null) return link.next_run_at;
  return Date.parse(link.next_ask_at) > Date.parse(link.next_run_at)
    ? link.next_ask_at
    : link.next_run_at;
}

function connectionRefs(
  list: readonly (LeadCandidate &
    Omit<Parcel["connections"][number], "ignored" | "answer" | "lead" | "next_ask_at"> & {
      readonly ignored: number;
      readonly ask_now: number;
      readonly next_ask_at: string | null;
      readonly next_run_at: string | null;
    })[],
): Parcel["connections"] {
  const lead = pickLead(list);
  return list.map((connection) => ({
    connection_id: connection.connection_id,
    provider: connection.provider,
    label: connection.label,
    kind: connection.kind,
    role: connection.role,
    read_by: connection.read_by,
    last_seen_at: connection.last_seen_at,
    ignored: connection.ignored === 1,
    answer: connection.kind === "tracking" ? connection.answer : null,
    answered_at: connection.kind === "tracking" ? connection.answered_at : null,
    next_ask_at: nextAskAt(connection),
    lead: connection === lead,
  }));
}

/** Reads parcels in the normalised shape, loading related rows in one query per table. */
export class ParcelRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly presentation: Presentation = RAW_PRESENTATION,
  ) {}

  /** One page of the parcel list (`list-query.ts`). */
  async list(filter: ParcelFilter, withHistory: boolean): Promise<Parcel[]> {
    const rows = await parcelPageQuery(this.db, filter, this.presentation.labelMode()).execute();
    const related = await this.#loadRelated(rows, withHistory);
    return rows.map((row) => this.#toParcel(row, related));
  }

  async get(id: string): Promise<Parcel | undefined> {
    const row = await this.db
      .selectFrom("parcels")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (row === undefined) {
      return undefined;
    }
    const related = await this.#loadRelated([row], true);
    return this.#toParcel(row, related);
  }

  /** A parcel the owner may see: undefined while every connection it came from is disabled. */
  async getVisible(id: string): Promise<Parcel | undefined> {
    const row = await this.db
      .selectFrom("parcels")
      .select("id")
      .where("id", "=", id)
      .where(parcelVisible)
      .executeTakeFirst();
    return row === undefined ? undefined : this.get(id);
  }

  /** These parcels, without history, by id; ids that do not exist are left out. */
  async byIds(ids: readonly string[]): Promise<Map<string, Parcel>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.selectFrom("parcels").selectAll().where("id", "in", ids).execute();
    const related = await this.#loadRelated(rows, false);
    return new Map(rows.map((row) => [row.id, this.#toParcel(row, related)]));
  }

  /** These parcels while the owner may see them, without history; others are left out. */
  async visibleByIds(ids: readonly string[]): Promise<Parcel[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .selectFrom("parcels")
      .selectAll()
      .where("id", "in", ids)
      .where(parcelVisible)
      .execute();
    const related = await this.#loadRelated(rows, false);
    return rows.map((row) => this.#toParcel(row, related));
  }

  /** Every visible parcel of these orders, archived ones included, without history. */
  async byOrders(orderIds: readonly string[]): Promise<{ orderId: string; parcel: Parcel }[]> {
    if (orderIds.length === 0) return [];
    const rows = await this.db
      .selectFrom("parcels")
      .innerJoin("order_parcels", "order_parcels.parcel_id", "parcels.id")
      .selectAll("parcels")
      .select("order_parcels.order_id")
      .where("order_parcels.order_id", "in", orderIds)
      .where(parcelVisible)
      .orderBy("parcels.first_seen_at")
      .orderBy("parcels.id")
      .execute();
    const related = await this.#loadRelated(rows, false);
    return rows.map((row) => ({ orderId: row.order_id, parcel: this.#toParcel(row, related) }));
  }

  /** The parcel stored for a carrier's number, by any of its sources (`findParcelByNumber`). */
  async findIdByTrackingNumber(
    carrier: string,
    trackingNumber: string,
  ): Promise<string | undefined> {
    return (await findParcelByNumber(this.db, carrier, trackingNumber))?.id;
  }

  /** The parcels' orders, oldest first; deleted ones are left out. */
  #orderLinks(ids: readonly string[]): Promise<{ parcel_id: string; order_id: string }[]> {
    return this.db
      .selectFrom("order_parcels")
      .innerJoin("orders", "orders.id", "order_parcels.order_id")
      .select(["order_parcels.parcel_id", "order_parcels.order_id"])
      .where("order_parcels.parcel_id", "in", ids)
      .where("orders.deleted_at", "is", null)
      .orderBy("orders.placed_at")
      .orderBy("orders.order_number")
      .execute();
  }

  /**
   * Pictured items of the orders' parcels, all of them (not only the parcels loaded), so an order
   * line without its own picture can show the one its parcel has, as the order page does.
   */
  async #orderPictures(orderIds: readonly string[]): Promise<readonly OrderPicture[]> {
    if (orderIds.length === 0) return [];
    return this.db
      .selectFrom("items")
      .select(["order_id", "parcel_id", "title", "image_ref"])
      .where("order_id", "in", orderIds)
      .where("image_ref", "is not", null)
      .orderBy("position")
      .execute();
  }

  /**
   * Without the history, only the scans' texts: how the parcel travels shows in every list, sync
   * page and event, not only on its own page (AU-1-23).
   */
  #scanTexts(ids: readonly string[]) {
    return this.db
      .selectFrom("parcel_events")
      .select(["parcel_id", "raw_status", "at"])
      .where("parcel_id", "in", ids)
      .execute();
  }

  async #loadRelated(rows: readonly ParcelRow[], withHistory: boolean): Promise<Related> {
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) {
      return {
        history: new Map(),
        items: new Map(),
        live: new Map(),
        connections: new Map(),
        orders: new Map(),
        listedBy: new Map(),
        places: new Map(),
        transports: new Map(),
      };
    }
    const links = await this.#orderLinks(ids);
    const orderIds = [...new Set(links.map((link) => link.order_id))];
    const pictures = this.#orderPictures(orderIds);
    const [events, texts, placed, items, live, connections, orders, orderItems, orderSizes] =
      await Promise.all([
        withHistory
          ? this.db
              .selectFrom("parcel_events")
              .selectAll()
              .where("parcel_id", "in", ids)
              .orderBy("at")
              .execute()
          : Promise.resolve([]),
        withHistory ? Promise.resolve([]) : this.#scanTexts(ids),
        // Each parcel's newest scan with a position: its place, also when the history is not loaded.
        this.db
          .selectFrom("parcel_events")
          .select(["parcel_id", "at", "location_text", "latitude", "longitude", "geocoded"])
          .where(
            "id",
            "in",
            this.db
              .selectFrom("parcels")
              .select((eb) =>
                eb
                  .selectFrom("parcel_events as scan")
                  .select("scan.id")
                  .whereRef("scan.parcel_id", "=", "parcels.id")
                  .where("scan.latitude", "is not", null)
                  .where("scan.longitude", "is not", null)
                  .orderBy("scan.at", "desc")
                  .orderBy("scan.id", "desc")
                  .limit(1)
                  .as("newest"),
              )
              .where("parcels.id", "in", ids),
          )
          .execute(),
        this.db
          .selectFrom("items")
          .selectAll()
          .where("parcel_id", "in", ids)
          .orderBy("position")
          .execute(),
        this.db.selectFrom("live_state").selectAll().where("parcel_id", "in", ids).execute(),
        this.db
          .selectFrom("parcel_connections")
          .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
          .select([
            "parcel_connections.parcel_id",
            "parcel_connections.connection_id",
            "parcel_connections.role",
            "parcel_connections.last_seen_at",
            "parcel_connections.missing_since",
            "parcel_connections.read_by",
            "parcel_connections.ignored",
            "parcel_connections.answer",
            "parcel_connections.answered_at",
            "parcel_connections.rank",
            "parcel_connections.next_ask_at",
            "parcel_connections.ask_now",
            "connections.next_run_at",
            "connections.provider",
            "connections.label",
            "connections.kind",
          ])
          .orderBy("connections.created_at")
          .where("parcel_connections.parcel_id", "in", ids)
          .execute(),
        orderIds.length === 0
          ? Promise.resolve([])
          : this.db
              .selectFrom("orders")
              .select(["id", "shop", "order_number"])
              .where("id", "in", orderIds)
              .execute(),
        orderIds.length === 0
          ? Promise.resolve([])
          : this.db
              .selectFrom("order_items")
              .selectAll()
              .where("order_id", "in", orderIds)
              .orderBy("order_id")
              .orderBy("position")
              .execute(),
        orderIds.length === 0
          ? Promise.resolve([])
          : this.db
              .selectFrom("order_parcels")
              .select((eb) => ["order_id", eb.fn.countAll<number>().as("count")])
              .where("order_id", "in", orderIds)
              .groupBy("order_id")
              .execute(),
      ]);
    const providerOf = new Map(connections.map((link) => [link.connection_id, link.provider]));
    const history = new Map<string, HistoryEntry[]>();
    for (const [parcelId, list] of groupBy(events, (event) => event.parcel_id)) {
      history.set(
        parcelId,
        list.map((event) => ({
          timestamp: event.at,
          status: parseStatus(event.status),
          raw_status: event.raw_status,
          location: event.location_text,
          latitude: event.latitude,
          longitude: event.longitude,
          approximate: event.geocoded === 1 && event.latitude !== null,
          connection_id: event.connection_id,
          provider:
            event.connection_id === null ? null : (providerOf.get(event.connection_id) ?? null),
          home_km:
            event.latitude === null || event.longitude === null
              ? null
              : homeKm(this.presentation.home(), {
                  latitude: event.latitude,
                  longitude: event.longitude,
                }),
        })),
      );
    }
    const places = new Map<string, Parcel["location"]>();
    for (const event of placed) {
      const { latitude, longitude } = event;
      if (latitude !== null && longitude !== null) {
        places.set(event.parcel_id, {
          latitude,
          longitude,
          source: "event",
          // A position looked up from the place name is only the town's centre.
          precision: event.geocoded === 1 ? "area" : "exact",
          name: event.location_text,
          address: null,
          at: event.at,
          home_km: homeKm(this.presentation.home(), { latitude, longitude }),
        });
      }
    }
    const itemMap = new Map<string, OwnItem[]>();
    for (const [parcelId, list] of groupBy(items, (item) => item.parcel_id)) {
      itemMap.set(
        parcelId,
        list.map((item) => ({
          orderId: item.order_id,
          item: {
            title: item.title,
            image_url: this.presentation.imagePath(item.image_ref),
            url: item.url,
            quantity: item.quantity,
            price: item.price,
            currency: item.currency,
          },
        })),
      );
    }
    const liveMap = new Map<string, Live>(
      live.map((row) => [row.parcel_id, liveOf(row, this.presentation.position(row.parcel_id))]),
    );
    const connectionMap = new Map<string, Parcel["connections"]>();
    const listedBy = new Map<string, Set<string>>();
    for (const [parcelId, list] of groupBy(connections, (connection) => connection.parcel_id)) {
      connectionMap.set(parcelId, connectionRefs(list));
      // Account and shop connections that currently list the parcel, by provider: proof that the
      // carrier knows the code even when its public tracking does not return it.
      listedBy.set(
        parcelId,
        new Set(
          list
            .filter(
              (connection) =>
                (connection.kind === "account" || connection.kind === "shop") &&
                connection.role !== "mail" &&
                connection.missing_since === null,
            )
            .map((connection) => connection.provider),
        ),
      );
    }
    const orderMap = buildOrders(orders, orderItems, orderSizes, await pictures, (ref) =>
      this.presentation.imagePath(ref),
    );

    return {
      transports: transportsOf(withHistory ? history : null, texts),
      history,
      items: itemMap,
      live: liveMap,
      connections: connectionMap,
      orders: new Map(
        [...groupBy(links, (link) => link.parcel_id)].map(([id, list]) => [
          id,
          list.flatMap((link) => orderMap.get(link.order_id) ?? []),
        ]),
      ),
      listedBy,
      places,
    };
  }

  #toParcel(row: ParcelRow, related: Related): Parcel {
    const orders = related.orders.get(row.id) ?? [];
    const items = itemsOf(row.id, related.items.get(row.id) ?? [], orders);
    const carrierStatus = statusOrUnknown(row.status);
    const manual = parseStatus(row.manual_status);
    const carrierDelivered = row.delivered === 1;
    const listed = related.listedBy.get(row.id)?.has(row.carrier) === true;
    return {
      carrier: row.carrier,
      tracking_number: row.tracking_number,
      sender: row.sender,
      receiver: row.receiver,
      status: effectiveStatus({ status: carrierStatus, manual_status: manual }),
      raw_status: row.raw_status,
      delivered: effectiveDelivered(carrierDelivered, manual),
      // Marked delivered by hand without a carrier's time: when it was marked.
      delivered_at: row.delivered_at ?? (manual === "delivered" ? row.manual_at : null),
      expected_from: row.expected_from,
      expected_to: row.expected_to,
      expected_days: expectedDays(row.expected_from, row.expected_to, this.presentation.timeZone),
      pickup: row.pickup === 1,
      pickup_point: row.pickup_point,
      delivery_photo:
        row.delivery_photo_ref === null ? null : `/api/v1/parcels/${row.id}/delivery-photo`,
      history: related.history.get(row.id) ?? [],
      // The carrier's own page, else its public tracking page from the shared rules (a parcel no
      // lookup found yet has none of its own).
      url: row.url ?? rulesTrackingUrl(row.carrier, row.tracking_number),
      id: row.id,
      direction: row.direction,
      label: row.label,
      display_name: displayName(
        row.label,
        row.tracking_number,
        items,
        this.presentation.labelMode(),
      ),
      manual_status: manual,
      carrier_status: carrierStatus,
      carrier_delivered: carrierDelivered,
      archived_at: row.archived_at,
      items,
      live: related.live.get(row.id) ?? null,
      location: currentLocation(
        related.live.get(row.id) ?? null,
        related.places.get(row.id) ?? null,
        this.presentation.home(),
      ),
      last_scan: related.places.get(row.id) ?? null,
      transport: related.transports.get(row.id) ?? "unknown",
      orders: orders.map((order) => ({
        shop: order.shop,
        order_number: order.order_number,
        items: order.items,
        id: order.id,
      })),
      connections: related.connections.get(row.id) ?? [],
      // Another connection of the same carrier (an account, or the shop that is also the carrier,
      // as Amazon) listing the parcel means the carrier found it, whatever its public tracking
      // answered or whether it was ever asked. It has been found since the app first saw it,
      // which is when a connection first listed it.
      lookup:
        row.lookup_state !== "found" && listed
          ? { state: "found", since: row.first_seen_at, checked_at: row.lookup_checked_at }
          : {
              state: row.lookup_state,
              since: row.lookup_since ?? (row.lookup_state === "found" ? row.first_seen_at : null),
              checked_at: row.lookup_checked_at,
            },
      first_seen_at: row.first_seen_at,
      updated_at: row.updated_at,
    };
  }
}

/** How each parcel travels: from its loaded history, else from its scans' texts alone. */
function transportsOf(
  history: ReadonlyMap<string, readonly HistoryEntry[]> | null,
  texts: readonly {
    readonly parcel_id: string;
    readonly raw_status: string;
    readonly at: string;
  }[],
): Map<string, Transport> {
  const transports = new Map<string, Transport>();
  if (history !== null) {
    for (const [parcelId, list] of history) transports.set(parcelId, transportOf(list));
    return transports;
  }
  for (const [parcelId, list] of groupBy(texts, (text) => text.parcel_id)) {
    transports.set(
      parcelId,
      transportOf(list.map((text) => ({ raw_status: text.raw_status, timestamp: text.at }))),
    );
  }
  return transports;
}
