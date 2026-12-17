import { afterEach, describe, expect, it } from "vitest";
import { FakeWorld, fakePost, fakeShop, fakeSource, snapshot } from "../fakes/carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";

/*
 * A shop or an email naming the carrier corrects a parcel's carrier that was only a guess (a
 * number matched to the wrong carrier, as a SSCC read as FedEx while the shop says "sent with
 * DHL"). Every number is made up.
 */
const NUMBER = "340000000000000017";

let context: TestContext;
afterEach(async () => {
  await context.close();
});

async function setUp(guessFound: boolean) {
  const guess = new FakeWorld();
  const shop = new FakeWorld();
  context = await createTestContext({
    providers: [
      fakeSource("guesscarrier", guess, { accepts: "[0-9]{18}" }),
      fakePost(new FakeWorld()),
      fakeShop(shop),
    ],
  });
  const parcel = await context.services.parcels.create({
    carrier: "guesscarrier",
    trackingNumber: NUMBER,
    direction: "receiving",
    label: null,
  });
  if (guessFound) {
    guess.listing = [
      snapshot({ carrier: "guesscarrier", trackingNumber: NUMBER, status: "in_transit", rawStatus: "On its way" }),
    ];
    await context.services.runner.run(
      (await context.services.db.selectFrom("connections").select("id").where("provider", "=", "guesscarrier").executeTakeFirstOrThrow()).id,
    );
  }
  const shopConnection = (
    await context.services.connections.create({
      provider: "fakeshop",
      kind: "shop",
      label: "shop",
      config: {},
      secret: null,
    })
  ).id;
  shop.listing = [
    snapshot({ carrier: "fakepost", trackingNumber: NUMBER, status: "in_transit", rawStatus: "Sent with Fake Post" }),
  ];
  await context.services.runner.run(shopConnection);
  return (await context.services.parcels.repository.get(parcel.id))?.carrier;
}

describe("a carrier named by a shop or an email", () => {
  it("corrects a carrier that no source of its own ever found", async () => {
    expect(await setUp(false)).toBe("fakepost");
  });

  it("leaves a carrier whose own source found the parcel", async () => {
    expect(await setUp(true)).toBe("guesscarrier");
  });
});
