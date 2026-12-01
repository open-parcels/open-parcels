import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeWorld, fakeShop, snapshot } from "../fakes/carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* A shop that names a shipment by its own id first and by a new number later. Codes are made up. */

let context: TestContext;
let shop: FakeWorld;

beforeEach(async () => {
  shop = new FakeWorld();
  context = await createTestContext({ providers: [fakeShop(shop)] });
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
  const [connection] = await context.services.db.selectFrom("connections").select("id").execute();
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
