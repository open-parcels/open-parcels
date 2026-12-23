import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CourierAddresses } from "../../src/geo/courier-addresses.js";
import { Geocoder, GeocodeError } from "../../src/geo/geocoder.js";
import { RAW_PRESENTATION } from "../../src/parcels/repository.js";
import { buildTimeline } from "../../src/parcels/timeline.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* Made-up coordinates far from anywhere real. */
const PLACE = { latitude: 10.5, longitude: 20.25 };

let context: TestContext;
beforeEach(async () => {
  context = await createTestContext();
});
afterEach(async () => {
  await context.close();
});

it("names the street where the courier was, asking once per place", async () => {
  const { services, clock } = context;
  const parcel = await services.parcels.create({
    carrier: "dhl_deutsche_post",
    trackingNumber: "TEST0000000009",
    direction: "receiving",
    label: null,
  });
  const live = { parcel_id: parcel.id, kind: "live", value: "en_route", ...PLACE } as const;
  const at = clock.now().toISOString();
  await services.db
    .insertInto("timeline_entries")
    .values([
      { ...live, at, stops_away: 5 },
      { ...live, at, stops_away: 4 },
    ])
    .execute();
  const addressAt = vi.fn(() => Promise.resolve<string | null>("Teststraße 1, Testtown, DE"));
  const addresses = new CourierAddresses({
    db: services.db,
    geocoder: { addressAt },
    bus: services.bus,
    clock,
    logger: services.logger,
    presentation: RAW_PRESENTATION,
  });

  addressAt.mockRejectedValueOnce(new GeocodeError("away"));
  expect(await addresses.runOnce()).toBe(0);
  expect(await addresses.runOnce()).toBe(1);
  expect(await addresses.runOnce()).toBe(0);
  expect(addressAt).toHaveBeenCalledTimes(2);
  const timeline = await buildTimeline(services.db, parcel);
  expect(timeline.filter((entry) => entry.kind === "live").map((entry) => entry.location)).toEqual([
    "Teststraße 1, Testtown, DE",
    "Teststraße 1, Testtown, DE",
  ]);
});

it("sends no courier position to the geocoder while place lookups are off (AU-1-49)", async () => {
  const { services, clock } = context;
  const parcel = await services.parcels.create({
    carrier: "dhl_deutsche_post",
    trackingNumber: "TEST0000000011",
    direction: "receiving",
    label: null,
  });
  await services.db
    .insertInto("timeline_entries")
    .values({
      parcel_id: parcel.id,
      kind: "live",
      value: "en_route",
      at: clock.now().toISOString(),
      stops_away: 2,
      ...PLACE,
    })
    .execute();
  const addressAt = vi.fn(() => Promise.resolve<string | null>("Teststraße 1"));
  let on = false;
  const addresses = new CourierAddresses({
    db: services.db,
    geocoder: { addressAt },
    bus: services.bus,
    clock,
    logger: services.logger,
    presentation: RAW_PRESENTATION,
    enabled: () => on,
  });
  expect(await addresses.runOnce()).toBe(0);
  expect(addressAt).not.toHaveBeenCalled();
  on = true;
  expect(await addresses.runOnce()).toBe(1);
});

it("forgets the addresses of positions no parcel keeps any more (AU-1-50)", async () => {
  const { services, clock } = context;
  const parcel = await services.parcels.create({
    carrier: "dhl_deutsche_post",
    trackingNumber: "TEST0000000010",
    direction: "receiving",
    label: null,
  });
  const at = clock.now().toISOString();
  await services.db
    .insertInto("timeline_entries")
    .values({ parcel_id: parcel.id, kind: "live", value: "en_route", at, stops_away: 3, ...PLACE })
    .execute();
  await services.db
    .insertInto("places")
    .values([
      { key: "@10.5000,20.2500", candidates: "[]", looked_at: at },
      { key: "@11.0000,21.0000", candidates: "[]", looked_at: at },
      { key: "Testtown", candidates: "[]", looked_at: at },
    ])
    .execute();
  const addresses = new CourierAddresses({
    db: services.db,
    geocoder: { addressAt: vi.fn() },
    bus: services.bus,
    clock,
    logger: services.logger,
    presentation: RAW_PRESENTATION,
  });
  expect(await addresses.prune()).toBe(1);
  const keys = await services.db.selectFrom("places").select("key").orderBy("key").execute();
  // The kept parcel's position and place names stay; the passed-by doorstep goes.
  expect(keys.map((row) => row.key)).toEqual(["@10.5000,20.2500", "Testtown"]);
});

it("asks the reverse endpoint beside the search and writes the address short", async () => {
  const asked: string[] = [];
  const answers: unknown[] = [
    { address: { road: "Teststraße", house_number: "1", town: "Testtown", country_code: "de" } },
    { error: "Unable to geocode" },
  ];
  const geocoder = new Geocoder({
    userAgent: () => "test",
    endpoint: () => "https://geo.example.test/search",
    sleep: () => Promise.resolve(),
    fetchImpl: (url) => {
      asked.push(String(url));
      return Promise.resolve(Response.json(answers.shift()));
    },
  });
  expect(await geocoder.addressAt(PLACE)).toBe("Teststraße 1, Testtown, DE");
  expect(await geocoder.addressAt(PLACE)).toBeNull();
  expect(asked[0]).toMatch(/^https:\/\/geo\.example\.test\/reverse\?lat=10\.5&lon=20\.25&/u);
});

it("tells every parcel at a looked-up place, not only the first (AU-1-101)", async () => {
  const { services, clock } = context;
  const ids: string[] = [];
  for (const number of ["TEST0000000010", "TEST0000000011"]) {
    const parcel = await services.parcels.create({
      carrier: "dhl_deutsche_post",
      trackingNumber: number,
      direction: "receiving",
      label: null,
    });
    ids.push(parcel.id);
    await services.db
      .insertInto("timeline_entries")
      .values({
        parcel_id: parcel.id,
        kind: "live",
        value: "en_route",
        ...PLACE,
        at: clock.now().toISOString(),
        stops_away: 3,
      })
      .execute();
  }
  const addressAt = vi.fn(() => Promise.resolve<string | null>("Teststraße 1, Testtown, DE"));
  const addresses = new CourierAddresses({
    db: services.db,
    geocoder: { addressAt },
    bus: services.bus,
    clock,
    logger: services.logger,
    presentation: RAW_PRESENTATION,
  });
  expect(await addresses.runOnce()).toBe(1);
  const told = await services.db
    .selectFrom("outbox")
    .select("parcel_id")
    .where("type", "=", "parcel.location_changed")
    .execute();
  expect(told.map((row) => row.parcel_id).sort()).toEqual([...ids].sort());
});
