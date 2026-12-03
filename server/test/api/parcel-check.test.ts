import { afterEach, beforeEach, expect, it } from "vitest";
import { FakeWorld, fakeShop, snapshot } from "../fakes/carriers.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";

let context: TestContext;
let shop: FakeWorld;

beforeEach(async () => {
  shop = new FakeWorld();
  context = await createTestContext({ providers: [fakeShop(shop)] });
});
afterEach(async () => {
  await context.close();
});

it("asks a parcel's connections again, at most once a minute and never while they back off", async () => {
  const { services, clock } = context;
  const app = await context.app();
  const session = await signIn(context, app);
  const headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
  const { id } = await services.connections.create({
    provider: "fakeshop",
    kind: "shop",
    label: "Shop",
    config: {},
    secret: null,
  });
  shop.listing = [
    snapshot({
      carrier: "fakeshop",
      trackingNumber: "SHOP-1",
      status: "in_transit",
      rawStatus: "Sorted",
    }),
  ];
  await services.connections.requestRun(id);
  await services.scheduler.runDue();
  const [parcel] = await services.parcels.repository.list({}, false);
  const check = async (parcelId = parcel?.id ?? "") => {
    const url = `/api/v1/parcels/${parcelId}/check`;
    return app.inject({ method: "POST", url, headers });
  };

  expect((await check()).json()).toEqual({ checking: [], recent: ["Shop"], waiting: [] });
  clock.advance(61_000);
  const response = await check();
  expect(response.statusCode).toBe(202);
  expect(response.json()).toEqual({ checking: ["Shop"], recent: [], waiting: [] });

  clock.advance(61_000);
  const until = new Date(clock.now().getTime() + 600_000).toISOString();
  await services.db.updateTable("connections").set({ backoff_until: until }).execute();
  expect((await check()).json()).toEqual({ checking: [], recent: [], waiting: ["Shop"] });
  expect((await check("00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
});
