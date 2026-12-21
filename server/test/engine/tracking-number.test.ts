import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normaliseTrackingNumber } from "../../src/engine/tracking-number.js";
import { trackEach } from "../../src/provider/api.js";
import { FakeWorld, fakePost, snapshot } from "../fakes/carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* One spelling per code. Every code here is made up. */

const UPS_TYPED = "1z 000 0a0 0000000001";
const UPS_CODE = "1Z0000A00000000001";

describe("the stored spelling of a code", () => {
  it("drops spaces and upper-cases a code the carrier's pattern accepts", () => {
    expect(normaliseTrackingNumber("ups", UPS_TYPED)).toBe(UPS_CODE);
    expect(normaliseTrackingNumber("gls", " 0000 0000 001 ")).toBe("00000000001");
  });

  it("drops dashes, dots and slashes when only that makes the carrier's own pattern accept it", () => {
    expect(normaliseTrackingNumber("slovak_parcel_service", "703-123-12345678")).toBe(
      "70312312345678",
    );
    expect(normaliseTrackingNumber("gls", "0000.0000/001")).toBe("00000000001");
    // CDL's pattern wants its dash; a carrier without a pattern of its own keeps a shop's key.
    expect(normaliseTrackingNumber("cdl", "123456789-0")).toBe("123456789-0");
    expect(normaliseTrackingNumber("amazon", "305-1234567-1234567")).toBe("305-1234567-1234567");
  });

  it("keeps opaque tokens and texts the pattern rejects as given, trimmed", () => {
    expect(normaliseTrackingNumber("budbee", " AbCdEf123 ")).toBe("AbCdEf123");
    expect(normaliseTrackingNumber("ups", "order #12")).toBe("order #12");
  });
});

describe("a lookup's answer", () => {
  it("is filed under the code as tracked, the carrier's own number kept as a reference", async () => {
    const result = await trackEach(["TRACKED0001"], /^\w+$/, () =>
      Promise.resolve(
        snapshot({ carrier: "x", trackingNumber: "CARRIER-ID-9", status: null, rawStatus: null }),
      ),
    );
    expect(result.snapshots[0]).toMatchObject({
      trackingNumber: "TRACKED0001",
      externalRef: "CARRIER-ID-9",
    });
  });
});

describe("codes in another spelling", () => {
  let context: TestContext;
  let post: FakeWorld;

  beforeEach(async () => {
    post = new FakeWorld();
    context = await createTestContext({ providers: [fakePost(post)] });
  });
  afterEach(async () => {
    await context.close();
  });

  it("are one parcel: typed by hand with spaces, echoed compact by the carrier", async () => {
    const typed = await context.services.parcels.create({
      carrier: "ups",
      trackingNumber: UPS_TYPED,
      direction: "receiving",
      label: null,
    });
    expect(typed.tracking_number).toBe(UPS_CODE);
    post.listing = [
      snapshot({
        carrier: "ups",
        trackingNumber: UPS_CODE.toLowerCase(),
        status: "in_transit",
        rawStatus: "On the way",
      }),
    ];
    const connection = await context.services.connections.create({
      provider: "fakepost",
      kind: "account",
      label: "account",
      config: {},
      secret: { username: "user@example.invalid", password: ["p", "q"].join("-") },
    });
    await context.services.runner.run(connection.id);
    const rows = await context.services.db.selectFrom("parcels").select(["id", "status"]).execute();
    expect(rows).toEqual([{ id: typed.id, status: "in_transit" }]);
  });
});
