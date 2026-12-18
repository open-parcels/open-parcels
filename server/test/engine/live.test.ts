import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_CAP_MS, LIVE_FAST_MS, LIVE_RETRY_MS, LiveTracker } from "../../src/engine/live.js";
import type { EphemeralMessage } from "../../src/events/bus.js";
import { courierTrack } from "../../src/parcels/courier-track.js";
import { RateLimitedError, TransientError } from "../../src/provider/api.js";
import { FakeWorld, fakeShop, reading, snapshot } from "../fakes/carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* Made-up coordinates far from anywhere real. */
const COURIER = { latitude: 10.5, longitude: 20.25 };

let context: TestContext;
let shop: FakeWorld;
let connectionId: string;
let positions: EphemeralMessage[];

beforeEach(async () => {
  shop = new FakeWorld();
  context = await createTestContext({ providers: [fakeShop(shop)] });
  connectionId = (
    await context.services.connections.create({
      provider: "fakeshop",
      kind: "shop",
      label: "Shop",
      config: {},
      secret: null,
    })
  ).id;
  positions = [];
  context.services.bus.subscribeEphemeral((message) => positions.push(message));
});
afterEach(async () => {
  await context.close();
});

async function poll(
  status: "in_transit" | "out_for_delivery" | "delivered",
  mapShown = false,
): Promise<string> {
  shop.listing = [
    snapshot({
      carrier: "fakeshop",
      trackingNumber: "SHOP-1",
      status,
      rawStatus: status,
      live: { ref: { trackingId: "made-up-1" }, mapShown },
    }),
  ];
  await context.services.connections.requestRun(connectionId);
  await context.services.scheduler.runDue();
  return (
    (await context.services.parcels.repository.list({ includeArchived: true }, false))[0]?.id ?? ""
  );
}

async function liveEvents(): Promise<Record<string, unknown>[]> {
  const rows = await context.services.db
    .selectFrom("outbox")
    .select(["type", "payload"])
    .where("type", "=", "parcel.live_updated")
    .orderBy("seq")
    .execute();
  return rows.map((row) => JSON.parse(row.payload) as Record<string, unknown>);
}

async function liveState(parcelId: string): Promise<string | undefined> {
  return (
    await context.services.db
      .selectFrom("live_state")
      .select("state")
      .where("parcel_id", "=", parcelId)
      .executeTakeFirst()
  )?.state;
}

describe("live courier tracking", () => {
  it("ends a session and clears its state when the connection stops offering the map", async () => {
    const parcelId = await poll("out_for_delivery", true);
    shop.liveScript = [reading("en_route", 4, COURIER)];
    await context.services.live.pass();
    expect(await liveState(parcelId)).toBe("en_route");

    // The next poll lists the parcel without a courier map.
    shop.listing = [
      snapshot({
        carrier: "fakeshop",
        trackingNumber: "SHOP-1",
        status: "in_transit",
        rawStatus: "in_transit",
        live: null,
      }),
    ];
    await context.services.connections.requestRun(connectionId);
    await context.services.scheduler.runDue();
    await vi.waitFor(async () => {
      expect(await liveState(parcelId)).toBeUndefined();
    });
    expect((await liveEvents()).map((event) => event["new_live_state"])).toEqual([
      "en_route",
      null,
    ]);
  });
  it("reads every 30 s while out for delivery, map or not, until the status changes", async () => {
    await poll("out_for_delivery");
    // No courier on the carrier's map yet: still read every 30 s, nobody needs to watch a map.
    for (let pass = 1; pass <= 3; pass += 1) {
      expect(await context.services.live.pass()).toBe(LIVE_FAST_MS);
      expect(shop.liveCalls).toHaveLength(pass);
    }
    await poll("in_transit");
    expect(await context.services.live.pass()).toBeNull();
    expect(shop.liveCalls).toHaveLength(3);
  });

  it("stops reading after 8 hours out for delivery, and starts afresh once it is out again", async () => {
    const parcelId = await poll("out_for_delivery", true);
    shop.liveScript = [reading("en_route", 4, COURIER), reading("en_route", 3, COURIER)];
    expect(await context.services.live.pass()).toBe(LIVE_FAST_MS);
    context.clock.advance(LIVE_CAP_MS - 1000);
    expect(await context.services.live.pass()).toBe(LIVE_FAST_MS);
    const calls = shop.liveCalls.length;
    context.clock.advance(1000);
    // The session still on the road ends once; full polls go on, reading the map does not.
    expect(await context.services.live.pass()).toBeNull();
    expect(await liveState(parcelId)).toBeUndefined();
    expect((await liveEvents()).map((event) => event["new_live_state"])).toEqual([
      "en_route",
      "en_route",
      null,
    ]);
    await poll("out_for_delivery", true);
    expect(await context.services.live.pass()).toBeNull();
    expect(shop.liveCalls).toHaveLength(calls);

    await poll("in_transit");
    await poll("out_for_delivery", true);
    expect(await context.services.live.pass()).toBe(LIVE_FAST_MS);
    expect(shop.liveCalls).toHaveLength(calls + 1);
  });

  it("keeps every status change, the first one included, in the timeline", async () => {
    const parcelId = await poll("in_transit");
    await poll("in_transit");
    await poll("out_for_delivery");
    const rows = await context.services.db
      .selectFrom("timeline_entries")
      .select("value")
      .where("parcel_id", "=", parcelId)
      .where("kind", "=", "status")
      .orderBy("id")
      .execute();
    expect(rows.map((row) => row.value)).toEqual(["in_transit", "out_for_delivery"]);
  });

  it("does not read parcels that are not out for delivery and show no map", async () => {
    await poll("in_transit");
    expect(await context.services.live.pass()).toBeNull();
    expect(shop.liveCalls).toHaveLength(0);
  });

  it("fires live_updated on start, state and stop changes, but never for a position alone", async () => {
    const parcelId = await poll("out_for_delivery", true);
    shop.liveScript = [
      reading("en_route", 12, COURIER),
      reading("en_route", 12, { latitude: 10.6, longitude: 20.3 }),
      reading("en_route", 13, COURIER),
      reading("next_stop", 0, COURIER),
    ];
    for (let pass = 0; pass < 4; pass += 1) {
      await context.services.live.pass();
    }
    const events = await liveEvents();
    expect(
      events.map((event) => [
        event["old_live_state"],
        event["new_live_state"],
        event["new_stops_away"],
      ]),
    ).toEqual([
      [null, "en_route", 12],
      ["en_route", "en_route", 13],
      ["en_route", "next_stop", 0],
    ]);
    expect(positions).toHaveLength(4);
    const parcel = await context.services.parcels.repository.get(parcelId);
    // The courier stays on the map until the delivery ends, the next stop included.
    expect(parcel?.live).toMatchObject({
      state: "next_stop",
      stops_away: 0,
      latitude: COURIER.latitude,
      longitude: COURIER.longitude,
    });
    // The message names its time in snake case like every other field, and only so.
    expect(positions.at(-1)?.payload).not.toHaveProperty("positionAt");
    expect(positions.at(-1)?.payload).toMatchObject({
      parcel_id: parcelId,
      position_at: "2026-11-18T14:00:00Z",
      stops_away: 0,
    });
  });

  it("says when the stop count is only a lower bound, and keeps it out of predictions", async () => {
    const parcelId = await poll("out_for_delivery", true);
    // DHL far away: "more than 10 stops", then an exact count closer in.
    shop.liveScript = [
      { ...reading("en_route", 10, COURIER), stopsMore: true },
      reading("en_route", 10, COURIER),
    ];
    await context.services.live.pass();
    expect((await context.services.parcels.repository.get(parcelId))?.live).toMatchObject({
      stops_away: 10,
      stops_more: true,
    });
    expect(positions.at(-1)?.payload).toMatchObject({ stops_away: 10, stops_more: true });
    // The same number, now exact, is a change of its own.
    await context.services.live.pass();
    expect((await context.services.parcels.repository.get(parcelId))?.live).toMatchObject({
      stops_away: 10,
      stops_more: false,
    });
    const timeline = await context.services.db
      .selectFrom("timeline_entries")
      .select(["stops_away", "stops_more"])
      .where("kind", "=", "live")
      .orderBy("id")
      .execute();
    expect(timeline).toEqual([
      { stops_away: 10, stops_more: 1 },
      { stops_away: 10, stops_more: 0 },
    ]);
  });

  it("keeps coordinates out of events and the live state", async () => {
    await poll("out_for_delivery", true);
    shop.liveScript = [reading("en_route", 5, COURIER)];
    await context.services.live.pass();
    const outbox = await context.services.db.selectFrom("outbox").select("payload").execute();
    const liveRows = await context.services.db.selectFrom("live_state").selectAll().execute();
    const stored = JSON.stringify([outbox, liveRows]);
    expect(stored).not.toContain("10.5");
    expect(stored).not.toContain("20.25");
    // The API overlays the in-memory position while the courier is en route.
    const parcel = (await context.services.parcels.repository.list({}, false))[0];
    expect(parcel?.live).toMatchObject({
      latitude: COURIER.latitude,
      longitude: COURIER.longitude,
    });
  });

  it("keeps every new place of the courier for the parcel's journey", async () => {
    const parcelId = await poll("out_for_delivery", true);
    const moved = { latitude: 10.75, longitude: 20.25 };
    // Standing still adds nothing; the stop count need not change for a new place.
    for (const place of [COURIER, COURIER, moved]) {
      shop.liveScript = [reading("en_route", 5, place)];
      await context.services.live.pass();
    }
    const track = await courierTrack(context.services.db, parcelId);
    expect(track).toMatchObject([COURIER, moved]);
  });

  it("keeps the courier's last place while the map leaves it out", async () => {
    const parcelId = await poll("out_for_delivery", true);
    shop.liveScript = [reading("en_route", 4, COURIER), reading("en_route", 3)];
    await context.services.live.pass();
    await context.services.live.pass();
    const parcel = await context.services.parcels.repository.get(parcelId);
    expect(parcel?.live).toMatchObject({ ...COURIER, stops_away: 3 });
    expect(parcel?.live?.position_at).not.toBeNull();
    expect(parcel?.location?.source).toBe("courier");
  });

  it("asks for an immediate full poll when the session reports delivered", async () => {
    await poll("out_for_delivery", true);
    shop.liveScript = [reading("en_route", 1, COURIER), reading("delivered", 0)];
    await context.services.live.pass();
    context.clock.advance(30_000);
    await context.services.live.pass();
    const connection = await context.services.connections.get(connectionId);
    expect(Date.parse(connection?.nextRunAt ?? "")).toBeLessThanOrEqual(
      context.clock.now().getTime(),
    );

    shop.listing = [
      snapshot({
        carrier: "fakeshop",
        trackingNumber: "SHOP-1",
        status: "delivered",
        rawStatus: "Delivered",
      }),
    ];
    await context.services.scheduler.runDue();
    const types = (
      await context.services.db
        .selectFrom("outbox")
        .select("type")
        .where("type", "like", "parcel.%")
        .orderBy("seq")
        .execute()
    ).map((row) => row.type);
    expect(types.slice(-2)).toEqual(["parcel.delivered", "parcel.updated"]);
    expect(await context.services.live.pass()).toBeNull();
  });

  it("does not re-read an ended session while the parcel is still listed out for delivery", async () => {
    await poll("out_for_delivery", true);
    shop.liveScript = [reading("en_route", 1, COURIER), reading("ended", null)];
    await context.services.live.pass();
    await context.services.live.pass();
    await poll("out_for_delivery", false);
    shop.liveScript = [reading("ended", null)];
    expect(await context.services.live.pass()).toBeNull();
    expect((await liveEvents()).map((event) => event["new_live_state"])).toEqual([
      "en_route",
      "ended",
    ]);
  });

  it("stops after three failed passes until the next full poll, and honours Retry-After", async () => {
    await poll("out_for_delivery", true);
    shop.liveScript = [new RateLimitedError("slow", 120)];
    expect(await context.services.live.pass()).toBe(120_000);
    // Waiting out the carrier's Retry-After: nothing is read before it ends.
    expect(await context.services.live.pass()).toBe(120_000);
    expect(shop.liveCalls).toHaveLength(1);
    context.clock.advance(120_000);
    shop.liveScript = [new TransientError("x"), new TransientError("x")];
    await context.services.live.pass();
    await context.services.live.pass();
    expect(await context.services.live.pass()).toBeNull();
    expect(shop.liveCalls).toHaveLength(3);
    await poll("out_for_delivery", true);
    shop.liveScript = [reading("en_route", 3, COURIER)];
    expect(await context.services.live.pass()).toBe(LIVE_FAST_MS);
  });

  it("lets one carrier's Retry-After hold back only its own reads (AU-1-11)", async () => {
    const parcelId = await poll("out_for_delivery", true);
    const other = await context.services.connections.create({
      provider: "fakeshop",
      kind: "shop",
      label: "Other shop",
      config: {},
      secret: null,
    });
    const second = await context.services.parcels.create({
      carrier: "fakeshop",
      trackingNumber: "SHOP-2",
      direction: "receiving",
      label: null,
    });
    await context.services.parcels.update(second.id, { manualStatus: "out_for_delivery" });
    context.services.live.setTargets(other.id, [
      { parcelId: second.id, target: { ref: { trackingId: "made-up-2" }, mapShown: true } },
    ]);
    // The first connection is told to wait an hour; the other is read as usual.
    shop.liveScript = [new RateLimitedError("slow", 3600), reading("en_route", 5, COURIER)];
    expect(await context.services.live.pass()).toBe(LIVE_FAST_MS);
    shop.liveScript = [reading("en_route", 4, COURIER)];
    await context.services.live.pass();
    // Only the connection that was not told to wait is read again.
    expect(shop.liveCalls).toHaveLength(3);
    expect(shop.liveCalls[2]).toEqual(shop.liveCalls[1]);
    expect(shop.liveCalls[2]).not.toEqual(shop.liveCalls[0]);
    expect(parcelId).not.toBe(second.id);
  });

  it("after a restart, lets only the connection following a session end it (OP-030)", async () => {
    const parcelId = await poll("out_for_delivery", true);
    shop.liveScript = [reading("en_route", 4, COURIER)];
    await context.services.live.pass();
    const other = await context.services.connections.create({
      provider: "fakeshop",
      kind: "shop",
      label: "Other shop",
      config: {},
      secret: null,
    });
    await context.services.db
      .insertInto("parcel_connections")
      .values({
        parcel_id: parcelId,
        connection_id: other.id,
        external_ref: null,
        role: "handoff",
        last_seen_at: context.clock.now().toISOString(),
      })
      .execute();
    // A tracker that starts empty, as after a restart.
    const { services } = context;
    const refresh = vi.fn(() => Promise.resolve());
    const restarted = new LiveTracker({
      db: services.db,
      runner: services.runner,
      bus: services.bus,
      clock: services.clock,
      logger: services.logger,
      refreshConnection: refresh,
      presentation: {
        position: () => undefined,
        imagePath: () => null,
        labelMode: () => services.settings.labelMode,
        timeZone: services.config.timeZone,
        providerName: (id) => id,
        home: () => null,
      },
    });
    // The courier is shown where it was last until its map is read again.
    await restarted.restore();
    expect(restarted.position(parcelId)).toMatchObject(COURIER);
    expect(refresh.mock.calls).toEqual([[connectionId]]);
    restarted.setTargets(other.id, []);
    // Ending a session takes a few local database calls; give the other connection's run time.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await liveState(parcelId)).toBe("en_route");
    restarted.setTargets(connectionId, []);
    // The owning connection's empty run ends the session, once.
    await vi.waitFor(async () => {
      expect(await liveState(parcelId)).toBeUndefined();
    });
    expect((await liveEvents()).map((event) => event["new_live_state"])).toEqual([
      "en_route",
      null,
    ]);
  });

  it("forgets the target of a parcel deleted since the last poll", async () => {
    const parcelId = await poll("out_for_delivery", true);
    await context.services.db.deleteFrom("parcels").where("id", "=", parcelId).execute();
    expect(await context.services.live.pass()).toBeNull();
    expect(shop.liveCalls).toHaveLength(0);
  });
});

describe("the live tracking loop", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs one chain of passes however often it is woken during a pass", async () => {
    vi.useFakeTimers();
    const live = context.services.live;
    let release: (next: number | null) => void = () => undefined;
    const pass = vi.spyOn(live, "pass").mockImplementation(
      () =>
        new Promise<number | null>((resolve) => {
          release = resolve;
        }),
    );
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(pass).toHaveBeenCalledTimes(1);
    // Wakes while the pass runs, as setTargets after every poll does.
    live.wake();
    live.wake();
    live.setTargets(connectionId, []);
    await vi.advanceTimersByTimeAsync(LIVE_FAST_MS);
    expect(pass).toHaveBeenCalledTimes(1);
    release(LIVE_FAST_MS);
    // One rerun for the wakes, right away, and nothing else.
    await vi.advanceTimersByTimeAsync(0);
    expect(pass).toHaveBeenCalledTimes(2);
    release(LIVE_FAST_MS);
    await vi.advanceTimersByTimeAsync(LIVE_FAST_MS - 1);
    expect(pass).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(pass).toHaveBeenCalledTimes(3);
    live.stop();
    release(LIVE_FAST_MS);
    await vi.advanceTimersByTimeAsync(LIVE_RETRY_MS);
    expect(pass).toHaveBeenCalledTimes(3);
  });
});
