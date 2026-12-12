import { describe, expect, it } from "vitest";
import { parcelDetail } from "../test/helpers";
import { homeState, journeyOf, journeyPath } from "./journey";

/* Made-up places far from anywhere real. */
const scan = (timestamp: string, latitude: number, longitude: number) => ({
  timestamp,
  status: "in_transit" as const,
  raw_status: "Sorted",
  location: "Testtown",
  latitude,
  longitude,
  approximate: false,
  connection_id: null,
  provider: null,
  home_km: latitude,
});

it("colours the home by how the delivery went", () => {
  const state = (overrides: Parameters<typeof parcelDetail>[0]) =>
    homeState(
      parcelDetail({ direction: "receiving", delivered: false, pickup: false, ...overrides }),
    );
  expect(state({ status: "out_for_delivery" })).toBe("waiting");
  expect(state({ status: "delivered", delivered: true })).toBe("delivered");
  expect(state({ status: "at_pickup_point" })).toBe("failed");
  expect(state({ status: "problem" })).toBe("failed");
  expect(state({ status: "delivered", delivered: true, direction: "sending" })).toBe("waiting");
});

describe("a parcel's journey", () => {
  const stops = journeyOf(
    parcelDetail({
      history: [
        scan("2026-11-18T12:00:00Z", 11, 21),
        scan("2026-11-18T08:00:00Z", 10, 20),
        // Delivered, with only the town's centre for a place.
        { ...scan("2026-11-18T14:00:00Z", 12, 22), approximate: true },
      ],
      courier_track: [
        {
          at: "2026-11-18T13:00:00.000Z",
          latitude: 11.5,
          longitude: 21.5,
          home_km: 3,
          speed_kmh: null,
        },
        {
          at: "2026-11-18T13:00:30.000Z",
          latitude: 11.5,
          longitude: 21.5,
          home_km: 3,
          speed_kmh: null,
        },
        {
          at: "2026-11-18T13:01:00.000Z",
          latitude: 11.6,
          longitude: 21.5,
          home_km: 2,
          speed_kmh: 40,
        },
      ],
    }),
  );

  it("has every scan and every new place of the courier, in order", () => {
    expect(stops.map((stop) => stop.point)).toEqual([
      [10, 20],
      [11, 21],
      [11.5, 21.5],
      [11.6, 21.5],
    ]);
  });

  it("keeps the server's distance from home for each place", () => {
    expect(stops.map((stop) => stop.homeKm)).toEqual([10, 11, 3, 2]);
    expect(stops.at(-1)?.speedKmh).toBe(40);
  });

  it("runs straight along the courier's positions", () => {
    expect(journeyPath(stops).slice(-2)).toEqual([
      [11.5, 21.5],
      [11.6, 21.5],
    ]);
    expect(journeyPath([])).toEqual([]);
  });
});
