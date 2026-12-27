import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeliveryPredictor } from "../../src/parcels/prediction.js";
import { buildTimeline } from "../../src/parcels/timeline.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* The parcel timeline and the learned arrival. Codes are made up. */

const HOUR = 60 * 60 * 1000;
let context: TestContext;

beforeEach(async () => {
  context = await createTestContext();
});
afterEach(async () => {
  await context.close();
});

const iso = (ms: number) => new Date(ms).toISOString();

async function parcel(code: string): Promise<string> {
  const created = await context.services.parcels.create({
    carrier: "fakepost",
    trackingNumber: code,
    direction: "receiving",
    label: null,
  });
  return created.id;
}

async function scan(
  parcelId: string,
  at: number,
  rawStatus: string,
  status: string | null,
  location: string | null = null,
) {
  await context.services.db
    .insertInto("parcel_events")
    .values({
      parcel_id: parcelId,
      connection_id: null,
      at: iso(at),
      status,
      raw_status: rawStatus,
      location_text: location,
      fingerprint: `${parcelId}-${String(at)}-${rawStatus}`,
    })
    .execute();
}

async function deliver(parcelId: string, at: number) {
  await context.services.db
    .updateTable("parcels")
    .set({ delivered: 1, status: "delivered", delivered_at: iso(at) })
    .where("id", "=", parcelId)
    .execute();
}

async function detail(parcelId: string) {
  const shown = await context.services.parcels.repository.get(parcelId);
  if (shown === undefined) throw new Error("parcel missing");
  const timeline = await buildTimeline(context.services.db, shown);
  return { shown, timeline };
}

describe("the parcel timeline", () => {
  it("starts with the order, then scans, courier-map updates and status changes, oldest first", async () => {
    const now = context.clock.now().getTime();
    const id = await parcel("FPTL0001");
    const order = crypto.randomUUID();
    await context.services.db
      .insertInto("orders")
      .values({
        id: order,
        shop: "fakeshop",
        order_number: "TL-1",
        placed_at: iso(now - 48 * HOUR),
        status: "shipped",
        created_at: iso(now - 48 * HOUR),
        updated_at: iso(now),
      })
      .execute();
    await context.services.db
      .insertInto("order_parcels")
      .values({ order_id: order, parcel_id: id })
      .execute();
    await context.services.db
      .insertInto("timeline_entries")
      .values([
        { order_id: order, at: iso(now - 30 * HOUR), kind: "order", value: "shipped" },
        { parcel_id: id, at: iso(now - HOUR), kind: "live", value: "en_route", stops_away: 2 },
      ])
      .execute();
    await scan(id, now - 3 * HOUR, "Out for delivery", "out_for_delivery");

    const { timeline } = await detail(id);
    expect(
      timeline.map((entry) => [entry.kind, entry.value ?? entry.text ?? entry.status]),
    ).toEqual([
      ["order", "ordered"],
      ["order", "shipped"],
      ["tracking", "Out for delivery"],
      ["live", "en_route"],
      // The status the parcel was created with, dated when the server saw it.
      ["status", "registered"],
    ]);
    expect(timeline[3]?.stops_away).toBe(2);
  });
});

describe("the learned arrival", () => {
  it("predicts from how long earlier parcels took after the same scan", async () => {
    const now = context.clock.now().getTime();
    // Three earlier parcels arrived 2, 3 and 4 hours after "Out for delivery".
    for (const [index, hours] of [2, 3, 4].entries()) {
      const earlier = await parcel(`FPTLOLD${String(index)}`);
      const start = now - (10 + index) * 24 * HOUR;
      await scan(earlier, start, "Out for delivery", "out_for_delivery");
      await deliver(earlier, start + hours * HOUR);
    }
    const id = await parcel("FPTLNEW1");
    await scan(id, now - 30 * 60 * 1000, "Out for delivery", "out_for_delivery");

    const { shown, timeline } = await detail(id);
    const prediction = await new DeliveryPredictor(context.services.db, context.clock).predict(
      shown,
      timeline,
    );
    expect(prediction).toMatchObject({
      at: iso(now - 30 * 60 * 1000 + 3 * HOUR),
      usual_minutes: 180,
      samples: 3,
      // No expected delivery from the carrier: the learned one is shown on its own.
      differs: true,
      step: { kind: "tracking", text: "Out for delivery", status: "out_for_delivery" },
    });
  });

  it("only learns from parcels still on their way after as long as this one", async () => {
    const now = context.clock.now().getTime();
    for (const [index, hours] of [1, 2, 3, 4].entries()) {
      const earlier = await parcel(`FPTLOLD${String(index)}`);
      const start = now - (10 + index) * 24 * HOUR;
      await scan(earlier, start, "Out for delivery", "out_for_delivery");
      await deliver(earlier, start + hours * HOUR);
    }
    const id = await parcel("FPTLNEW2");
    // Out for 2.5 hours already: only the 3 and 4 hour parcels are left, too few.
    await scan(id, now - 2.5 * HOUR, "Out for delivery", "out_for_delivery");
    const { shown, timeline } = await detail(id);
    expect(
      await new DeliveryPredictor(context.services.db, context.clock).predict(shown, timeline),
    ).toBeNull();
  });

  it("agrees with an expected window it falls into", async () => {
    const now = context.clock.now().getTime();
    for (const [index, hours] of [2, 3, 4].entries()) {
      const earlier = await parcel(`FPTLOLD${String(index)}`);
      const start = now - (10 + index) * 24 * HOUR;
      await scan(earlier, start, "Zugestellt bald", null);
      await deliver(earlier, start + hours * HOUR);
    }
    const id = await parcel("FPTLNEW3");
    await scan(id, now, "Zugestellt bald", null);
    await context.services.db
      .updateTable("parcels")
      .set({ expected_from: iso(now + 2 * HOUR), expected_to: iso(now + 5 * HOUR) })
      .where("id", "=", id)
      .execute();
    const { shown, timeline } = await detail(id);
    expect(
      await new DeliveryPredictor(context.services.db, context.clock).predict(shown, timeline),
    ).toMatchObject({
      at: iso(now + 3 * HOUR),
      differs: false,
    });
  });

  it("learns from the same place first: one depot takes longer than another", async () => {
    const now = context.clock.now().getTime();
    const depots = [
      ["Fast Depot", [2, 2, 2]],
      ["Slow Depot", [8, 8, 8]],
    ] as const;
    let index = 0;
    for (const [depot, hours] of depots) {
      for (const taken of hours) {
        index += 1;
        const earlier = await parcel(`FPTLOLD${String(index)}`);
        const start = now - (10 + index) * 24 * HOUR;
        await scan(earlier, start, "Arrived at depot", "in_transit", depot);
        await deliver(earlier, start + taken * HOUR);
      }
    }
    const id = await parcel("FPTLNEW4");
    await scan(id, now, "Arrived at depot", "in_transit", "slow  depot");
    const { shown, timeline } = await detail(id);
    expect(
      await new DeliveryPredictor(context.services.db, context.clock).predict(shown, timeline),
    ).toMatchObject({
      at: iso(now + 8 * HOUR),
      basis: "place",
      samples: 3,
      step: { location: "slow  depot" },
    });
    // A place nobody learned from yet falls back to the step anywhere (2 to 8 hours: about 5).
    const other = await parcel("FPTLNEW5");
    await scan(other, now, "Arrived at depot", "in_transit", "New Depot");
    const next = await detail(other);
    expect(
      await new DeliveryPredictor(context.services.db, context.clock).predict(
        next.shown,
        next.timeline,
      ),
    ).toMatchObject({ at: iso(now + 5 * HOUR), basis: "step", samples: 6 });
  });

  it("learns the last stops from how far the courier still was from home", async () => {
    const now = context.clock.now().getTime();
    const home = { latitude: 50, longitude: 8 };
    // About 0.5 km and about 10 km north of home.
    const near = { latitude: 50.0045, longitude: 8 };
    const far = { latitude: 50.09, longitude: 8 };
    const runs = [
      [near, 0.25],
      [near, 0.25],
      [near, 0.25],
      [far, 1.5],
      [far, 1.5],
      [far, 1.5],
    ] as const;
    for (const [index, [where, hours]] of runs.entries()) {
      const earlier = await parcel(`FPTLOLD${String(index)}`);
      const start = now - (10 + index) * 24 * HOUR;
      await context.services.db
        .insertInto("timeline_entries")
        .values({
          parcel_id: earlier,
          at: iso(start),
          kind: "live",
          value: "en_route",
          stops_away: 2,
          ...where,
        })
        .execute();
      await deliver(earlier, start + hours * HOUR);
    }
    const id = await parcel("FPTLNEW6");
    await context.services.db
      .insertInto("timeline_entries")
      .values({
        parcel_id: id,
        at: iso(now),
        kind: "live",
        value: "en_route",
        stops_away: 2,
        ...far,
      })
      .execute();
    const { shown, timeline } = await detail(id);
    const prediction = await new DeliveryPredictor(
      context.services.db,
      context.clock,
      () => home,
    ).predict(shown, timeline);
    expect(prediction).toMatchObject({
      at: iso(now + 1.5 * HOUR),
      basis: "distance",
      samples: 3,
      step: { kind: "live", stops_away: 2 },
    });
    expect(prediction?.step.distance_km).toBeCloseTo(10, 0);
  });
});

describe("the learned model", () => {
  it("is built once for requests at the same time, and again when Home moves (AU-1-83)", async () => {
    const id = await parcel("FPTLSHARE");
    await scan(id, context.clock.now().getTime() - HOUR, "Out for delivery", "out_for_delivery");
    const { shown, timeline } = await detail(id);
    let home = { latitude: 52.5, longitude: 13.4 };
    const predictor = new DeliveryPredictor(context.services.db, context.clock, () => home);
    const selectFrom = vi.spyOn(context.services.db, "selectFrom");
    await Promise.all([predictor.predict(shown, timeline), predictor.predict(shown, timeline)]);
    const once = selectFrom.mock.calls.length;
    expect(once).toBeGreaterThan(0);
    await predictor.predict(shown, timeline);
    expect(selectFrom.mock.calls.length).toBe(once);
    home = { latitude: 48.1, longitude: 11.6 };
    await predictor.predict(shown, timeline);
    expect(selectFrom.mock.calls.length).toBe(once * 2);
  });
});
