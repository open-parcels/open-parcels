import { afterEach, beforeEach, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";
import { FakeWorld, fakeSource, waitingCarriers } from "../fakes/carriers.js";

let context: TestContext;
let app: App;

beforeEach(async () => {
  // Carriers that take the made-up numbers added here (decision record 0008: no carrier picker).
  context = await createTestContext({
    providers: [
      ...waitingCarriers(),
      fakeSource("testpost", new FakeWorld(), { accepts: "TEST[0-9]{4}", needsSettings: true }),
    ],
  });
  app = await context.app();
});
afterEach(async () => {
  await context.close();
});

it("links a parcel no lookup found yet to its carrier's public tracking page", async () => {
  const session = await signIn(context, app);
  const headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
  const add = async (carrier: string, number: string) =>
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/parcels",
        headers,
        payload: { carrier, tracking_number: number },
      })
    ).json<{ url: string | null }>().url;
  // Made-up numbers.
  expect(await add("dhl_deutsche_post", "00340434000000000001")).toBe(
    "https://www.dhl.com/global-en/home/tracking.html?tracking-id=00340434000000000001",
  );
  expect(await add("hermes", "H1000000000000000001")).toMatch(/^https:\/\/.*H1000000000000000001/);
  // A carrier the rules list no page for keeps none.
  expect(await add("testpost", "TEST0001")).toBeNull();
});
