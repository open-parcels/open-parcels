import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeWorld, fakePost, fakeShop, snapshot } from "../fakes/carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* A shop that names a shipment by its own id first and by a new number later. Codes are made up. */

let context: TestContext;
let shop: FakeWorld;

beforeEach(async () => {
  shop = new FakeWorld();
  context = await createTestContext({ providers: [fakeShop(shop), fakePost(new FakeWorld())] });
});
afterEach(async () => {
  await context.close();
});

const listed = (trackingNumber: string, externalRef: string) =>
  snapshot({
    carrier: "fakeshop",
    trackingNumber,
    status: "in_transit",
    rawStatus: "On the way",
    externalRef,
  });

async function run(): Promise<{ id: string; tracking_number: string }[]> {
  const [connection] = await context.services.db
    .selectFrom("connections")
    .select("id")
    .where("kind", "=", "shop")
    .execute();
  const id =
    connection?.id ??
    (
      await context.services.connections.create({
        provider: "fakeshop",
        kind: "shop",
        label: "shop",
        config: {},
        secret: { refreshToken: ["r", "t"].join("-") },
      })
    ).id;
  await context.services.runner.run(id);
  return context.services.db
    .selectFrom("parcels")
    .select(["id", "tracking_number"])
    .where("removed_at", "is", null)
    .orderBy("first_seen_at")
    .execute();
}

describe("a shop's listing under a new tracking number", () => {
  it("stays one parcel, which takes the new number", async () => {
    shop.listing = [listed("SHIPID0001", "ORDER-1/SHIPID0001")];
    const [first] = await run();
    shop.listing = [listed("CARRIER0000000001", "ORDER-1/SHIPID0001")];
    expect(await run()).toEqual([{ id: first?.id, tracking_number: "CARRIER0000000001" }]);
  });

  it("is a new parcel when the shop's reference changed too", async () => {
    shop.listing = [listed("SHIPID0001", "ORDER-1/SHIPID0001")];
    await run();
    shop.listing = [
      listed("SHIPID0001", "ORDER-1/SHIPID0001"),
      listed("SHIPID0002", "ORDER-1/SHIPID0002"),
    ];
    expect((await run()).map((row) => row.tracking_number)).toEqual(["SHIPID0001", "SHIPID0002"]);
  });
});

const item = (title: string) => ({
  title,
  imageUrl: null,
  url: null,
  externalId: null,
  quantity: null,
  price: null,
  currency: null,
});

const line = (trackingNumber: string, externalRef: string, titles: readonly string[]) =>
  snapshot({
    carrier: "fakeshop",
    trackingNumber,
    status: "registered",
    rawStatus: "Not shipped yet",
    externalRef,
    items: titles.map(item),
    order: { shop: "fakeshop", orderNumber: "ORDER-2", placedAt: null },
  });

describe("an order's lines that ship", () => {
  it("fold into the shipment that carries their items, not standing beside it", async () => {
    shop.listing = [
      line("ORDER-2-aaaa", "ORDER-2/ORDER-2-aaaa", ["Siren"]),
      line("ORDER-2-bbbb", "ORDER-2/ORDER-2-bbbb", ["Bulbs"]),
      line("ORDER-2-cccc", "ORDER-2/ORDER-2-cccc", ["Shaver head"]),
    ];
    await run();
    // Siren and bulbs ship together; the shaver head is still waiting.
    shop.listing = [
      line("SHIP0000001", "ORDER-2/SHIP0000001", ["Siren", "Bulbs"]),
      line("ORDER-2-cccc", "ORDER-2/ORDER-2-cccc", ["Shaver head"]),
    ];
    const parcels = await run();
    expect(parcels.map((row) => row.tracking_number)).toEqual(["ORDER-2-cccc", "SHIP0000001"]);
    // The order's lines are in the shipment now, not in no parcel.
    const lines = await context.services.db
      .selectFrom("order_items")
      .select(["title", "parcel_id"])
      .where("title", "in", ["Siren", "Bulbs"])
      .execute();
    expect(lines.map((row) => row.parcel_id)).toEqual([parcels[1]?.id, parcels[1]?.id]);
  });

  it.each([
    { kind: "tracking" as const, left: ["SHIP0000001"] },
    { kind: "account" as const, left: ["ORDER-2-aaaa", "SHIP0000001"] },
  ])(
    "fold although a lookup asked about them, not when an account has them ($kind)",
    async (row) => {
      shop.listing = [line("ORDER-2-aaaa", "ORDER-2/ORDER-2-aaaa", ["Siren"])];
      const [waiting] = await run();
      const other = await context.services.connections.create({
        provider: "fakepost",
        kind: row.kind,
        label: "Other source",
        config: {},
        secret: null,
      });
      await context.services.db
        .insertInto("parcel_connections")
        .values({
          parcel_id: waiting?.id ?? "",
          connection_id: other.id,
          role: "primary",
          last_seen_at: context.clock.now().toISOString(),
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
      shop.listing = [line("SHIP0000001", "ORDER-2/SHIP0000001", ["Siren"])];
      expect((await run()).map((parcel) => parcel.tracking_number)).toEqual(row.left);
    },
  );

  it("never folds a real shipment that dropped out, only a line (AU-1-70)", async () => {
    // A shipment with carrier scans, then a second one with the same item title.
    shop.listing = [
      {
        ...line("SHIP0000001", "ORDER-2/SHIP0000001", ["Socks"]),
        history: [
          { at: "2026-11-18T08:00:00Z", status: "in_transit", rawStatus: "Sorted", location: null },
        ],
      },
    ];
    await run();
    shop.listing = [line("SHIP0000002", "ORDER-2/SHIP0000002", ["Socks"])];
    expect((await run()).map((row) => row.tracking_number)).toEqual(["SHIP0000001", "SHIP0000002"]);
  });

  it("stay when two listed parcels carry their item (which one is not clear)", async () => {
    shop.listing = [line("ORDER-2-aaaa", "ORDER-2/ORDER-2-aaaa", ["Socks"])];
    await run();
    shop.listing = [
      line("SHIP0000001", "ORDER-2/SHIP0000001", ["Socks"]),
      line("SHIP0000002", "ORDER-2/SHIP0000002", ["Socks"]),
    ];
    expect((await run()).map((row) => row.tracking_number)).toEqual([
      "ORDER-2-aaaa",
      "SHIP0000001",
      "SHIP0000002",
    ]);
  });

  it("keep one order line when the shop adds its own id to a line it named by title", async () => {
    shop.listing = [line("ORDER-2-aaaa", "ORDER-2/ORDER-2-aaaa", ["Socks"])];
    await run();
    shop.listing = [
      {
        ...line("SHIP0000001", "ORDER-2/SHIP0000001", []),
        items: [{ ...item("Socks"), externalId: "line-1" }],
      },
    ];
    const [shipment] = await run();
    const lines = await context.services.db
      .selectFrom("order_items")
      .select(["title", "external_id", "parcel_id"])
      .execute();
    expect(lines).toEqual([{ title: "Socks", external_id: "line-1", parcel_id: shipment?.id }]);
  });
});

describe("news about a parcel and its orders", () => {
  const scans = (steps: readonly string[]) =>
    snapshot({
      carrier: "fakeshop",
      trackingNumber: "NEWS000001",
      status: "in_transit",
      rawStatus: steps.at(-1) ?? null,
      history: steps.map((rawStatus, hour) => ({
        at: `2026-11-18T0${String(hour)}:00:00.000Z`,
        status: "in_transit" as const,
        rawStatus,
        location: null,
      })),
      order: { shop: "fakeshop", orderNumber: "ORDER-9", placedAt: null },
    });
  const news = async () => {
    const rows = await context.services.db
      .selectFrom("outbox")
      .select(["type", "payload"])
      .where("type", "in", ["parcel.updated", "order.updated"])
      .orderBy("seq")
      .execute();
    return rows.map((row) => [
      row.type,
      Object.keys((JSON.parse(row.payload) as { changes: object }).changes),
    ]);
  };

  it("announces every new tracking step once, also when the status stays the same", async () => {
    shop.listing = [scans(["Left the courier facility"])];
    await run();
    expect(await news()).toEqual([]);
    shop.listing = [scans(["Left the courier facility", "Arrived at the final station"])];
    await run();
    expect(await news()).toEqual([["parcel.updated", ["raw_status", "scan", "scan_at"]]]);
    await run();
    expect(await news()).toHaveLength(1);
    shop.listing = [
      {
        ...scans(["Left the courier facility", "Delivered"]),
        status: "delivered",
        delivered: true,
      },
    ];
    await run();
    const [, parcel, order] = await news();
    expect(parcel?.[1]).toContain("status");
    expect(order).toEqual(["order.updated", ["status", "delivered_parcels"]]);
  });
});

describe("several orders shipped in one parcel", () => {
  const shipment = (orderNumber: string, titles: readonly string[]) =>
    snapshot({
      carrier: "fakeshop",
      trackingNumber: "SHARED0001",
      status: "in_transit",
      rawStatus: "Shipped",
      externalRef: `${orderNumber}/SHARED`,
      items: titles.map(item),
      orderItems: titles.map(item),
      order: { shop: "fakeshop", orderNumber, placedAt: null },
    });

  it("keeps every order's items in the parcel, and the parcel in every order", async () => {
    const lamps = shipment("ORDER-7", ["Lamps", "Siren"]);
    const shaver = shipment("ORDER-8", ["Shaver head"]);
    shop.listing = [lamps, shaver];
    await run();
    // Reported again in another order: nothing moves.
    shop.listing = [shaver, lamps];
    const [row, ...others] = await run();
    expect(others).toEqual([]);
    const parcel = await context.services.parcels.repository.get(row?.id ?? "");
    expect(parcel?.orders.map((order) => order.order_number)).toEqual(["ORDER-7", "ORDER-8"]);
    expect(parcel?.items.map((entry) => entry.title)).toEqual(["Lamps", "Siren", "Shaver head"]);
    const { orders } = await context.services.orders.list({ view: "all", limit: 10, offset: 0 });
    expect(orders.map((order) => order.parcels.map((entry) => entry.id))).toEqual([
      [parcel?.id],
      [parcel?.id],
    ]);
    expect(new Set(orders.map((order) => order.status))).toEqual(new Set(["shipped"]));

    const first = orders.find((order) => order.order_number === "ORDER-7");
    await context.services.orders.delete(first?.id ?? "");
    const left = await context.services.parcels.repository.get(row?.id ?? "");
    expect(left?.orders.map((order) => order.order_number)).toEqual(["ORDER-8"]);
  });
});

describe("a shop's line list that changes (AU-1-65)", () => {
  it("keeps the lines it still lists, so a return keeps the line it names", async () => {
    const shipped = (titles: readonly string[]) =>
      snapshot({
        carrier: "fakeshop",
        trackingNumber: "LINES0001",
        status: "in_transit",
        rawStatus: "Shipped",
        externalRef: "ORDER-9/LINES",
        items: titles.map(item),
        orderItems: titles.map(item),
        order: { shop: "fakeshop", orderNumber: "ORDER-9", placedAt: null },
      });
    shop.listing = [shipped(["Lamp", "Cable"])];
    await run();
    const ids = async () =>
      Object.fromEntries(
        (await context.services.db.selectFrom("order_items").select(["id", "title"]).execute()).map(
          (line) => [line.title, line.id],
        ),
      );
    const before = await ids();
    shop.listing = [shipped(["Lamp", "Cable", "Plug"])];
    await run();
    const after = await ids();
    expect(after["Lamp"]).toBe(before["Lamp"]);
    expect(after["Cable"]).toBe(before["Cable"]);
    expect(Object.keys(after).sort()).toEqual(["Cable", "Lamp", "Plug"]);
    shop.listing = [shipped(["Cable"])];
    await run();
    expect(await ids()).toEqual({ Cable: before["Cable"] });
  });
});

describe("a return's own parcel on a complete listing (AU-1-69)", () => {
  it("counts as listed, so it is never judged gone", async () => {
    shop.listing = [
      {
        ...listed("SHOP0000001", "ORDER-5/SHOP0000001"),
        order: { shop: "fakeshop", orderNumber: "ORDER-5", placedAt: null },
      },
    ];
    shop.returns = [
      {
        order: { shop: "fakeshop", orderNumber: "ORDER-5" },
        externalRef: "R-1",
        status: "label_created",
        reason: null,
        returnBy: null,
        dropOff: [],
        cost: null,
        labelUrl: null,
        tracking: { carrier: "fakeshop", trackingNumber: "RETURN0001" },
        refund: null,
        items: [],
        mayCreate: true,
      },
    ];
    await run();
    await run();
    context.clock.advance(7 * 60 * 60 * 1000);
    await context.services.reconciler.judgeRemovals();
    const numbers = await context.services.db
      .selectFrom("parcels")
      .select("tracking_number")
      .where("removed_at", "is", null)
      .orderBy("tracking_number")
      .execute();
    expect(numbers.map((row) => row.tracking_number)).toEqual(["RETURN0001", "SHOP0000001"]);
  });
});
