import { afterEach, beforeEach, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import { RateLimitedError } from "../../src/provider/errors.js";
import { FakeWorld, fakePost, fakeSource, snapshot } from "../fakes/carriers.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";

/* `POST /api/v1/lookups`: asking providers directly, storing nothing. Every code is made up. */

let context: TestContext;
let app: App;
let headers: Record<string, string>;
const alpha = new FakeWorld();
const lookup = new FakeWorld();
const post = new FakeWorld();

beforeEach(async () => {
  alpha.listing = [
    snapshot({
      carrier: "alpha",
      trackingNumber: "AL123456",
      status: "in_transit",
      rawStatus: "x",
    }),
  ];
  context = await createTestContext({
    providers: [
      fakeSource("alpha", alpha, { accepts: "AL[0-9]{6}" }),
      fakeSource("lookup", lookup, { accepts: ".*", lookup: true, empty: ["AL123456"] }),
      fakeSource("nobody", new FakeWorld(), { accepts: "AL[0-9]{6}" }),
      // Keeps run state in its session, like keyless carriers (and GLS's app registration).
      fakePost(post),
    ],
  });
  app = await context.app();
  const session = await signIn(context, app);
  headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
  for (const provider of ["alpha", "lookup", "fakepost"]) {
    await context.services.connections.create({
      provider,
      kind: "tracking",
      label: provider,
      config: {},
      secret: null,
    });
  }
});
afterEach(async () => {
  await context.close();
});

const ask = (payload: Record<string, string>) =>
  app.inject({ method: "POST", url: "/api/v1/lookups", headers, payload });

interface Answer {
  provider: string;
  outcome: string;
  snapshots?: { trackingNumber: string; empty?: boolean }[];
  until?: string;
  error?: { kind: string };
}

it("asks one provider, forced, and stores nothing", async () => {
  const response = await ask({ tracking_number: "al 123-456", provider: "alpha" });
  expect(response.statusCode).toBe(200);
  const [answer] = response.json<{ answers: Answer[] }>().answers;
  expect(answer).toMatchObject({ provider: "alpha", outcome: "found" });
  expect(answer?.snapshots?.[0]?.trackingNumber).toBe("AL123456");
  expect(alpha.trackCalls.at(-1)).toEqual(["AL123456"]);
  expect(alpha.forcedCalls.at(-1)).toEqual(["AL123456"]);
  expect(await context.services.db.selectFrom("parcels").select("id").execute()).toEqual([]);
  expect(
    await context.services.db.selectFrom("parcel_connections").select("parcel_id").execute(),
  ).toEqual([]);
});

it("keeps what a provider saved in its session during the probe (AU-1-12)", async () => {
  const response = await ask({ tracking_number: "FP123456", provider: "fakepost" });
  expect(response.statusCode).toBe(200);
  const row = await context.services.db
    .selectFrom("connections")
    .select("session_blob")
    .where("provider", "=", "fakepost")
    .executeTakeFirst();
  // A rotated token or a registered app instance is the connection's from now on.
  expect(row?.session_blob).not.toBeNull();
});

it("asks every accepting provider without one named, saying which could not be asked", async () => {
  const answers = (await ask({ tracking_number: "AL123456" })).json<{ answers: Answer[] }>()
    .answers;
  const outcomes = Object.fromEntries(answers.map((answer) => [answer.provider, answer.outcome]));
  expect(outcomes).toEqual({ alpha: "found", lookup: "empty", nobody: "no_connection" });
});

it("keeps a carrier's pause: a connection waiting is not asked, a 429 pauses it", async () => {
  alpha.failWith = new RateLimitedError("slow down", 120);
  const failed = (await ask({ tracking_number: "AL123456", provider: "alpha" })).json<{
    answers: Answer[];
  }>().answers[0];
  expect(failed).toMatchObject({ outcome: "failed", error: { kind: "rate_limited" } });
  alpha.failWith = undefined;
  const calls = alpha.trackCalls.length;
  const waiting = (await ask({ tracking_number: "AL123456", provider: "alpha" })).json<{
    answers: Answer[];
  }>().answers[0];
  expect(waiting?.outcome).toBe("waiting");
  expect(alpha.trackCalls.length).toBe(calls);
});

it("refuses a provider that is not installed", async () => {
  expect((await ask({ tracking_number: "AL123456", provider: "nope" })).statusCode).toBe(404);
});
