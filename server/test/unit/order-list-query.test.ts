import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ORDER_VIEWS, inView, type Order } from "../../src/domain/order-lifecycle.js";
import { linkOrderParcel } from "../../src/engine/order-parcels.js";
import type { OrderSortKey } from "../../src/orders/list-query.js";
import { newParcelRow } from "../../src/parcels/new-row.js";
import { createTestContext, type TestContext } from "../helpers.js";

let context: TestContext;

beforeEach(async () => {
  context = await createTestContext();
});
afterEach(async () => {
  await context.close();
});

/** A small fixed-seed generator, so a failure always reproduces. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

const PARCEL_STATUSES = [
  "registered",
  "unknown",
  "in_transit",
  "out_for_delivery",
  "at_pickup_point",
  "delivered",
  "problem",
  "returning",
] as const;
const REPORTED = [null, "ordered", "shipped", "delivered", "cancelled", "refunded"] as const;
const MODES = [null, null, null, "archived", "kept"] as const;

describe("the order list's SQL page", () => {
  it("puts every order in the views its built status and archiving say", async () => {
    const next = random(7);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
    const now = context.clock.now();
    const day = (offset: number): string =>
      new Date(now.getTime() + offset * 86_400_000).toISOString();
    const db = context.services.db;
    for (let n = 0; n < 300; n += 1) {
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      const mode = pick(MODES);
      await db
        .insertInto("orders")
        .values({
          id,
          shop: "example",
          order_number: `O-${String(n)}`,
          placed_at: next() < 0.2 ? null : day(-Math.floor(next() * 60)),
          status: pick(REPORTED),
          created_at: day(-Math.floor(next() * 60)),
          updated_at: day(-1),
          archive_mode: mode,
          archived_at: mode === "archived" ? day(-2) : null,
        })
        .execute();
      const parcels = Math.floor(next() * 4);
      for (let p = 0; p < parcels; p += 1) {
        const status = pick(PARCEL_STATUSES);
        const manual = next() < 0.15 ? pick(PARCEL_STATUSES) : null;
        const parcelId = crypto.randomUUID();
        await db
          .insertInto("parcels")
          .values(
            newParcelRow(
              {
                id: parcelId,
                carrier: "example",
                trackingNumber: `T${String(n)}X${String(p)}`,
                direction: "receiving",
                now: day(-5),
              },
              {
                status,
                delivered: status === "delivered" ? 1 : 0,
                manual_status: manual,
                archived_at: next() < 0.4 ? day(-Math.floor(next() * 10)) : null,
              },
            ),
          )
          .execute();
        await linkOrderParcel(db, id, parcelId);
      }
    }
    const all: Order[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await context.services.orders.list({ view: "all", limit: 100, offset });
      all.push(...page.orders);
      if (!page.more) break;
    }
    expect(all).toHaveLength(300);
    for (const view of ORDER_VIEWS) {
      const listed = await context.services.orders.list({ view, limit: 1000, offset: 0 });
      const expected = all.filter((order) => inView(view, order.status, order.archived));
      expect(
        listed.orders.map((order) => order.id),
        view,
      ).toEqual(expected.map((order) => order.id));
    }
  });
});

describe("the order list's sort", () => {
  /** Made-up orders: a, b and c have values for every column, d has none of them. */
  async function seed(): Promise<void> {
    const db = context.services.db;
    const rows = [
      {
        n: "a",
        placed: "2026-11-03",
        label: null,
        title: "Desk lamp",
        total: 30,
        until: "2026-12-20",
      },
      {
        n: "b",
        placed: "2026-11-01",
        label: "Kitchen",
        title: "Pan",
        total: null,
        until: "2026-12-10",
      },
      {
        n: "c",
        placed: "2026-11-02",
        label: null,
        title: "bike bell",
        total: 5,
        until: "2027-01-05",
      },
      { n: "d", placed: "2026-11-04", label: null, title: null, total: null, until: null },
    ];
    for (const row of rows) {
      const id = `00000000-0000-4000-8000-00000000000${row.n}`;
      await db
        .insertInto("orders")
        .values({
          id,
          shop: "example",
          order_number: `Z-${row.n}`,
          placed_at: `${row.placed}T10:00:00.000Z`,
          status: row.n === "c" ? "delivered" : null,
          created_at: `${row.placed}T10:00:00.000Z`,
          updated_at: `${row.placed}T10:00:00.000Z`,
          label: row.label,
          return_until: row.until,
          total_amount: row.n === "c" ? row.total : null,
          total_currency: row.n === "c" ? "EUR" : null,
        })
        .execute();
      if (row.title === null) continue;
      // Order a's total is the sum of its priced lines: 2 × 10 + 10.
      const lines = row.n === "a" ? [row.title, "Bulb"] : [row.title];
      for (const [position, title] of lines.entries()) {
        await db
          .insertInto("order_items")
          .values({
            order_id: id,
            position,
            title,
            image_ref: null,
            url: null,
            external_id: null,
            quantity: row.n === "a" && position === 0 ? 2 : null,
            price: row.n === "a" ? 10 : null,
            currency: row.n === "a" ? "EUR" : null,
            parcel_id: null,
          })
          .execute();
      }
    }
  }

  async function sorted(key: string): Promise<string[]> {
    const desc = key.startsWith("-");
    const page = await context.services.orders.list({
      view: "all",
      limit: 100,
      offset: 0,
      sort: { key: key.replace(/^-/, "") as OrderSortKey, desc },
    });
    return page.orders.map((order) => order.order_number.replace("Z-", ""));
  }

  it("sorts by each column both ways, orders without a value last", async () => {
    await seed();
    expect(await sorted("-placed")).toEqual(["d", "a", "c", "b"]);
    expect(await sorted("placed")).toEqual(["b", "c", "a", "d"]);
    // Label, else first line, else number; case does not matter.
    expect(await sorted("name")).toEqual(["c", "a", "b", "d"]);
    expect(await sorted("-name")).toEqual(["d", "b", "a", "c"]);
    // Ordered (a, b, d by placed date) before delivered (c).
    expect(await sorted("status")).toEqual(["d", "a", "b", "c"]);
    expect(await sorted("total")).toEqual(["c", "a", "d", "b"]);
    expect(await sorted("-total")).toEqual(["a", "c", "d", "b"]);
    expect(await sorted("return_until")).toEqual(["b", "a", "c", "d"]);
    expect(await sorted("-return_until")).toEqual(["c", "a", "b", "d"]);
    const totals = (await context.services.orders.list({ view: "all", limit: 9, offset: 0 }))
      .orders;
    // The SQL total is the one the order shows.
    expect(totals.find((order) => order.order_number === "Z-a")?.total?.amount).toBe(30);
  });

  it("searches the order number, the label and the items' titles, every word", async () => {
    await seed();
    const found = async (search: string): Promise<string[]> =>
      (
        await context.services.orders.list({ view: "all", limit: 100, offset: 0, search })
      ).orders.map((order) => order.order_number.replace("Z-", ""));
    expect(await found("LAMP")).toEqual(["a"]);
    expect(await found("kitchen")).toEqual(["b"]);
    expect(await found("z-c")).toEqual(["c"]);
    // Words may sit in different lines of the order.
    expect(await found("desk bulb")).toEqual(["a"]);
    expect(await found("desk pan")).toEqual([]);
    // LIKE's own wildcards match only themselves.
    expect(await found("%")).toEqual([]);
    expect(await found("z_a")).toEqual([]);
    expect(await found("  ")).toEqual(["d", "a", "c", "b"]);
  });
});
