import { describe, expect, it } from "vitest";
import { courierSpeedKmh, legSpeeds, legsKm, tripOf } from "../../src/geo/speed.js";

/** Due north from 50°N 8°E: one degree of latitude is about 111.2 km. */
const at = (seconds: number, km: number): { at: string; latitude: number; longitude: number } => ({
  at: new Date(Date.UTC(2026, 11, 12, 7) + seconds * 1000).toISOString(),
  latitude: 50 + km / 111.195,
  longitude: 8,
});
const START = Date.UTC(2026, 11, 12, 7);

describe("the courier's speed", () => {
  it("is measured over the last two minutes", () => {
    // Slow at first, then 0.8 km every 30 s (96 km/h) for the last two minutes.
    const track = [at(0, 0), at(30, 0.1), at(60, 0.9), at(90, 1.7), at(120, 2.5), at(150, 3.3)];
    expect(courierSpeedKmh(track, START + 160_000)).toBe(96);
  });

  it("is unknown with one position, too short a span, a stale one or a GPS jump", () => {
    expect(courierSpeedKmh([at(0, 0)], START)).toBeNull();
    expect(courierSpeedKmh([at(0, 0), at(10, 0.2)], START + 10_000)).toBeNull();
    expect(courierSpeedKmh([at(0, 0), at(30, 0.8)], START + 30_000 + 6 * 60_000)).toBeNull();
    expect(courierSpeedKmh([at(0, 0), at(30, 5)], START + 30_000)).toBeNull();
  });

  it("is zero while the courier stands", () => {
    expect(courierSpeedKmh([at(0, 1), at(30, 1), at(60, 1)], START + 60_000)).toBe(0);
  });
});

describe("the trip so far", () => {
  it("adds up the straight lines and averages over the whole time, depots included", () => {
    // 255 km in 14 hours.
    expect(tripOf([at(0, 0), at(14 * 3600, 255)])).toEqual({
      distance_km: 255,
      hours: 14,
      speed_kmh: 18,
    });
  });

  it("says nothing under a kilometre or ten minutes", () => {
    expect(tripOf([at(0, 0), at(3600, 0.5)])).toBeNull();
    expect(tripOf([at(0, 0), at(300, 5)])).toBeNull();
    expect(tripOf([])).toBeNull();
  });
});

describe("the distance between scans", () => {
  it("is left out for the first scan and for one in the same town", () => {
    expect(legsKm([at(0, 0), at(3600, 0.3), at(7200, 100)])).toEqual([null, null, 99.7]);
  });
});

describe("each place's speed from the one before", () => {
  it("is the straight line over the time between, unknown first, too soon or too fast", () => {
    // 0.8 km in 30 s (96 km/h), then the same place 5 s later, then a jump of 5 km in 30 s.
    expect(legSpeeds([at(0, 0), at(30, 0.8), at(35, 0.8), at(65, 5.8)], 200)).toEqual([
      null,
      96,
      null,
      null,
    ]);
  });
});
