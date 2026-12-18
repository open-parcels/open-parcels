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

async function setUp(guessFound: boolean, named = NUMBER) {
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
      snapshot({
        carrier: "guesscarrier",
        trackingNumber: NUMBER,
        status: "in_transit",
        rawStatus: "On its way",
      }),
    ];
    await context.services.runner.run(
      (
        await context.services.db
          .selectFrom("connections")
          .select("id")
          .where("provider", "=", "guesscarrier")
          .executeTakeFirstOrThrow()
      ).id,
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
    snapshot({
      carrier: "fakepost",
      trackingNumber: named,
      status: "in_transit",
      rawStatus: "Sent with Fake Post",
    }),
  ];
  await context.services.runner.run(shopConnection);
  const after = await context.services.parcels.repository.get(parcel.id);
  const all = await context.services.db.selectFrom("parcels").select("id").execute();
  return { carrier: after?.carrier, number: after?.tracking_number, parcels: all.length };
}

describe("a carrier named by a shop or an email", () => {
  it("finds the guessed parcel under DHL's 00 + SSCC spelling and takes that number", async () => {
    expect(await setUp(false, `00${NUMBER}`)).toEqual({
      carrier: "fakepost",
      number: `00${NUMBER}`,
      parcels: 1,
    });
  });

  it("corrects a carrier that no source of its own ever found", async () => {
    expect(await setUp(false)).toEqual({ carrier: "fakepost", number: NUMBER, parcels: 1 });
  });

  it("leaves a carrier whose own source found the parcel", async () => {
    expect((await setUp(true)).carrier).toBe("guesscarrier");
  });
});
