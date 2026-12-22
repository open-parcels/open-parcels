import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import { demoCarrier } from "../../src/carriers/demo/index.js";
import { demoShop } from "../../src/carriers/demo_shop/index.js";
import { registerBuiltin } from "../manifests.js";
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CollageMaker, rowsFor } from "../../src/images/collage.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";

/* Pictures are made up on the spot; no network is used. */

let context: TestContext;
let app: App;
let headers: Record<string, string>;

/** A small PNG in one colour, standing in for a shop's item picture. */
async function png(): Promise<Buffer> {
  return sharp({
    create: { width: 40, height: 40, channels: 3, background: { r: 200, g: 80, b: 40 } },
  })
    .png()
    .toBuffer();
}

beforeEach(async () => {
  const picture = await png();
  context = await createTestContext({
    providers: [registerBuiltin(demoCarrier), registerBuiltin(demoShop)],
    fetchImpl: () =>
      Promise.resolve(new Response(picture, { headers: { "content-type": "image/png" } })),
  });
  app = await context.app();
  const session = await signIn(context, app);
  headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
  for (const provider of ["demo_shop", "demo"] as const) {
    const connection = await context.services.connections.create({
      provider,
      kind: provider === "demo" ? "account" : "shop",
      label: provider,
      config: {},
      secret: null,
    });
    await context.services.runner.run(connection.id);
  }
});
afterEach(async () => {
  await context.close();
});

interface ParcelBody {
  id: string;
  tracking_number: string;
  display_name: string;
  items: { title: string }[];
  orders: { order_number: string; items: { title: string; parcel_id: string | null }[] }[];
}

async function parcel(trackingNumber: string): Promise<ParcelBody> {
  const list = (await app.inject({ url: "/api/v1/parcels?limit=50", headers })).json<
    ParcelBody[] | { items: ParcelBody[] }
  >();
  const found = (Array.isArray(list) ? list : list.items).find(
    (p) => p.tracking_number === trackingNumber,
  );
  if (found === undefined) throw new Error(`no ${trackingNumber}`);
  return (await app.inject({ url: `/api/v1/parcels/${found.id}`, headers })).json<ParcelBody>();
}

describe("items on orders and parcels", () => {
  it("lists the whole order, links lines to their parcel and keeps unplaced ones on the order", async () => {
    const lamp = await parcel("DEMO0000000002");
    expect(lamp.items.map((item) => item.title)).toEqual(["Desk lamp"]);
    expect(lamp.orders[0]?.order_number).toBe("DEMO-1001");
    const lines = lamp.orders[0]?.items ?? [];
    expect(lines.map((line) => line.title)).toEqual([
      "Coffee mug, blue",
      "Tea towel",
      "Desk lamp",
      "Gift voucher, 20 EUR",
    ]);
    expect(lines.find((line) => line.title === "Desk lamp")?.parcel_id).toBe(lamp.id);
    expect(lines.find((line) => line.title === "Gift voucher, 20 EUR")?.parcel_id).toBeNull();
  });

  it("names parcels after their items when asked, else by their tracking code", async () => {
    expect((await parcel("DEMO0000000001")).display_name).toBe("DEMO0000000001");
    const put = await app.inject({
      method: "PUT",
      url: "/api/v1/settings/parcel-label",
      headers,
      payload: { parcel_label: "items" },
    });
    expect(put.json()).toMatchObject({ parcel_label: "items" });
    expect((await parcel("DEMO0000000001")).display_name).toBe("Coffee mug, blue, Tea towel");
    const settings = await context.services.db
      .selectFrom("outbox")
      .select("type")
      .where("type", "=", "settings.updated")
      .execute();
    expect(settings).toHaveLength(1);
  });

  it("gives an order line without a picture its parcel's picture, for the order's picture", async () => {
    const lamp = await parcel("DEMO0000000002");
    const orderId = (lamp.orders[0] as { id?: string } | undefined)?.id ?? "";
    // An order mail names the items without pictures; the shop's parcel has them.
    await context.services.db.updateTable("order_items").set({ image_ref: null }).execute();
    const order = (await app.inject({ url: `/api/v1/orders/${orderId}`, headers })).json<{
      items: { title: string; image_url: string | null }[];
    }>();
    const ownPicture = (lamp.items[0] as { image_url?: string | null } | undefined)?.image_url;
    expect(ownPicture).toBeTruthy();
    expect(order.items.find((line) => line.title === "Desk lamp")?.image_url).toBe(ownPicture);
    const picture = await app.inject({ url: `/api/v1/orders/${orderId}/picture`, headers });
    expect(picture.statusCode).toBe(200);
  });

  it("gives the parcel page's order lines the pictures of the order's other parcels", async () => {
    // The order mail has no pictures; the lamp's own parcel has one (the order page showed it).
    await context.services.db.updateTable("order_items").set({ image_ref: null }).execute();
    const lamp = await parcel("DEMO0000000002");
    const ownPicture = (lamp.items[0] as { image_url?: string | null } | undefined)?.image_url;
    expect(ownPicture).toBeTruthy();
    const mug = await parcel("DEMO0000000001");
    const line = mug.orders[0]?.items.find((entry) => entry.title === "Desk lamp") as
      { image_url?: string | null } | undefined;
    expect(line?.image_url).toBe(ownPicture);
  });

  it("announces a rename and an unarchive, so apps get a push ping (parcel.updated)", async () => {
    const mug = await parcel("DEMO0000000001");
    const updates = async (): Promise<string[]> =>
      (
        await context.services.db
          .selectFrom("outbox")
          .select("payload")
          .where("type", "=", "parcel.updated")
          .where("parcel_id", "=", mug.id)
          .execute()
      ).map((row) => row.payload);
    const patch = (payload: object) =>
      app.inject({ method: "PATCH", url: `/api/v1/parcels/${mug.id}`, headers, payload });
    expect((await patch({ label: "Mugs" })).statusCode).toBe(200);
    expect((await updates()).some((payload) => payload.includes('"label"'))).toBe(true);
    await patch({ archived: true });
    await patch({ archived: false });
    expect((await updates()).some((payload) => payload.includes('"archived_at"'))).toBe(true);
  });

  it("draws the item pictures as one square picture", async () => {
    const mugs = await parcel("DEMO0000000001");
    const picture = await app.inject({ url: `/api/v1/parcels/${mugs.id}/picture`, headers });
    expect(picture.statusCode).toBe(200);
    expect(picture.headers["content-type"]).toBe("image/png");
    const meta = await sharp(picture.rawPayload).metadata();
    expect([meta.width, meta.height]).toEqual([256, 256]);
  });
});

describe("image proxy paths", () => {
  it("accepts the long paths of long picture addresses (no 414)", async () => {
    const response = await app.inject({
      url: `/img/${"a".repeat(600)}.${"b".repeat(32)}`,
      headers,
    });
    expect(response.statusCode).not.toBe(414);
  });
});

describe("rowsFor", () => {
  // Tiles per row, top to bottom: no cell is ever left empty.
  it.each([
    { count: 1, rows: [1] },
    { count: 2, rows: [2] },
    { count: 3, rows: [2, 1] },
    { count: 4, rows: [2, 2] },
    { count: 5, rows: [3, 2] },
    { count: 6, rows: [3, 3] },
    { count: 7, rows: [3, 3, 1] },
    { count: 8, rows: [3, 3, 2] },
    { count: 9, rows: [3, 3, 3] },
    { count: 12, rows: [3, 3, 3] },
  ])("lays out $count pictures in rows of $rows", ({ count, rows }) => {
    expect(rowsFor(count)).toEqual(rows);
  });
});

describe("CollageMaker", () => {
  it("builds the same items once when asked twice at once (AU-1-102)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "op-collages-"));
    try {
      const maker = new CollageMaker(dir);
      const picture = await png();
      let loads = 0;
      const load = () => {
        loads += 1;
        return Promise.resolve(picture);
      };
      const [first, second] = await Promise.all([
        maker.make(["a", "b"], load),
        maker.make(["a", "b"], load),
      ]);
      expect(first).toBe(second);
      expect(loads).toBe(2);
      expect((await readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps only complete collages and prunes old ones (OP-029)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "op-collages-"));
    try {
      let now = Date.now();
      const maker = new CollageMaker(dir, () => now);
      const picture = await png();
      let failing = true;
      const load = (name: string) => Promise.resolve(failing && name === "b" ? null : picture);
      // One picture failed: the collage is drawn but not kept, so the next call tries again.
      // It says so, for a short cache (AU-6-10).
      expect(await maker.make(["a", "b"], load)).toMatchObject({ complete: false });
      expect(await readdir(dir)).toEqual([]);
      failing = false;
      expect(await maker.make(["a", "b"], load)).toMatchObject({ complete: true });
      expect(await maker.make(["a", "b"], load)).toMatchObject({ complete: true });
      const files = await readdir(dir);
      expect(files).toHaveLength(1);

      expect(await maker.prune()).toBe(0);
      const old = new Date(now - 31 * 24 * 60 * 60 * 1000);
      await utimes(path.join(dir, files[0] ?? ""), old, old);
      now += 1;
      expect(await maker.prune()).toBe(1);
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
