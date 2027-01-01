import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mergeParcel, type ParcelState } from "../../src/engine/merge.js";
import { fingerprint } from "../../src/engine/snapshot-fields.js";
import { rewriteOffsetTimes } from "../../src/db/migrations/0059-stored-times-and-raw.js";
import { toUtc } from "../../src/engine/utc.js";
import { FakeWorld, fakePost, scan, snapshot } from "../fakes/carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* Times with an offset against UTC times. Every code is made up. */

const STORED: ParcelState = {
  direction: "receiving",
  status: "out_for_delivery",
  rawStatus: "Out for delivery",
  statusAt: "2026-11-18T14:00:00.000Z",
  delivered: false,
  deliveredAt: null,
  expectedFrom: null,
  expectedTo: null,
  pickup: false,
  pickupPoint: null,
  url: null,
  sender: null,
  receiver: null,
  weightKg: null,
};

describe("times with an offset", () => {
  it("are canonical UTC once normalised; dates and unreadable text stay as they are", () => {
    expect(toUtc("2026-11-18T14:30:00+01:00")).toBe("2026-11-18T13:30:00.000Z");
    expect(toUtc("2026-11-18T14:30:00Z")).toBe("2026-11-18T14:30:00.000Z");
    expect(toUtc("2026-11-18")).toBe("2026-11-18");
    expect(toUtc("soon")).toBe("soon");
  });

  it("never let an older scan with an offset take a newer UTC status back", () => {
    const older = snapshot({
      carrier: "fakepost",
      trackingNumber: "FP9001",
      status: "in_transit",
      rawStatus: "Moving",
      // 13:30 UTC, half an hour before the stored scan, though it sorts after it as text.
      history: [scan("2026-11-18T14:30:00+01:00", "Moving", "in_transit")],
    });
    expect(mergeParcel(STORED, older, "carrier").status).toBe("out_for_delivery");
    expect(mergeParcel(STORED, older, "secondary").status).toBe("out_for_delivery");
  });
});

describe("an answer older than the status", () => {
  it("does not bring an old pickup point back", () => {
    const older = {
      ...snapshot({
        carrier: "fakepost",
        trackingNumber: "FP9004",
        status: "in_transit",
        rawStatus: "Moving",
        history: [scan("2026-11-18T10:00:00.000Z", "Moving", "in_transit")],
      }),
      pickupPoint: "Old shop",
    };
    const stored = { ...STORED, pickupPoint: "New shop" };
    expect(mergeParcel(stored, older, "carrier").pickupPoint).toBe("New shop");
    // Without scans it is not known to be older: the carrier's word counts.
    const untimed = { ...older, history: [] };
    expect(mergeParcel(stored, untimed, "carrier").pickupPoint).toBe("Old shop");
  });
});

describe("the carrier's own account beside its tracking", () => {
  it("comes first: while it works, tracking never takes its status back", async () => {
    const context = await createTestContext({ providers: [fakePost(new FakeWorld())] });
    try {
      const { connections, reconciler, db } = context.services;
      const base = { provider: "fakepost", config: {} };
      const account = await connections.create({
        ...base,
        kind: "account",
        label: "account",
        secret: { username: "user@example.invalid", password: ["p", "q"].join("-") },
      });
      const tracking = await connections.create({
        ...base,
        kind: "tracking",
        label: "tracking",
        secret: null,
      });
      const at = (hour: string, status: "out_for_delivery" | "in_transit") => ({
        snapshots: [
          snapshot({
            carrier: "fakepost",
            trackingNumber: "FP9005",
            status,
            rawStatus: status,
            history: [scan(`2026-11-18T${hour}:00:00.000Z`, status, status)],
          }),
        ],
        complete: false,
      });
      const status = async () =>
        (await db.selectFrom("parcels").select("status").executeTakeFirstOrThrow()).status;
      await reconciler.ingest(account.id, at("09", "out_for_delivery"));
      await reconciler.ingest(tracking.id, at("10", "in_transit"));
      expect(await status()).toBe("out_for_delivery");

      // Signed out, the account says nothing any more: tracking is the carrier's word again.
      await db
        .updateTable("connections")
        .set({ state: "needs_sign_in" })
        .where("id", "=", account.id)
        .execute();
      await reconciler.ingest(tracking.id, at("11", "in_transit"));
      expect(await status()).toBe("in_transit");
    } finally {
      await context.close();
    }
  });
});

describe("stored times", () => {
  let context: TestContext;
  let post: FakeWorld;

  beforeEach(async () => {
    post = new FakeWorld();
    context = await createTestContext({ providers: [fakePost(post)] });
  });
  afterEach(async () => {
    await context.close();
  });

  it("are written as UTC whatever offset the provider sent", async () => {
    post.listing = [
      snapshot({
        carrier: "fakepost",
        trackingNumber: "FP9002",
        status: "delivered",
        rawStatus: "Delivered",
        deliveredAt: "2026-11-18T10:30:00+01:00",
        history: [scan("2026-11-18T10:30:00+01:00", "Delivered", "delivered")],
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
    const parcel = await context.services.db
      .selectFrom("parcels")
      .select(["status_at", "delivered_at"])
      .executeTakeFirstOrThrow();
    expect(parcel).toEqual({
      status_at: "2026-11-18T09:30:00.000Z",
      delivered_at: "2026-11-18T09:30:00.000Z",
    });
    const events = await context.services.db.selectFrom("parcel_events").select("at").execute();
    expect(events).toEqual([{ at: "2026-11-18T09:30:00.000Z" }]);
  });

  it("are rewritten as UTC by migration 0059, keeping history entries unique", async () => {
    const now = context.clock.now().toISOString();
    const id = "00000000-0000-4000-8000-000000000091";
    await context.services.db
      .insertInto("parcels")
      .values({
        id,
        carrier: "fakepost",
        tracking_number: "FP9003",
        direction: "receiving",
        status: "in_transit",
        raw_status: "Moving",
        status_at: "2026-11-18T14:30:00+01:00",
        delivered: 0,
        expected_from: "2026-11-19T08:00:00+01:00",
        expected_to: "2026-11-19T12:00:00Z",
        pickup: 0,
        label: null,
        first_seen_at: now,
        last_seen_at: now,
        updated_at: now,
      })
      .execute();
    const entry = (at: string) => ({
      parcel_id: id,
      connection_id: null,
      at,
      status: "in_transit",
      raw_status: "Moving",
      location_text: null,
      fingerprint: fingerprint({ at, rawStatus: "Moving", location: null }),
    });
    // The same scan stored twice by an older version: once with its offset, once in UTC.
    await context.services.db
      .insertInto("parcel_events")
      .values([entry("2026-11-18T14:30:00+01:00"), entry("2026-11-18T13:30:00.000Z")])
      .execute();

    expect(await rewriteOffsetTimes(context.services.db)).toBe(4);
    expect(await rewriteOffsetTimes(context.services.db)).toBe(0);

    const parcel = await context.services.db
      .selectFrom("parcels")
      .select(["status_at", "expected_from", "expected_to"])
      .executeTakeFirstOrThrow();
    expect(parcel).toEqual({
      status_at: "2026-11-18T13:30:00.000Z",
      expected_from: "2026-11-19T07:00:00.000Z",
      expected_to: "2026-11-19T12:00:00.000Z",
    });
    const events = await context.services.db
      .selectFrom("parcel_events")
      .select(["at", "fingerprint"])
      .execute();
    expect(events).toEqual([
      {
        at: "2026-11-18T13:30:00.000Z",
        fingerprint: fingerprint({
          at: "2026-11-18T13:30:00.000Z",
          rawStatus: "Moving",
          location: null,
        }),
      },
    ]);
  });
});
