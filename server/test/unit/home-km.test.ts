import { describe, expect, it } from "vitest";
import { homeKm } from "../../src/parcels/repository.js";

describe("how far a place is from home", () => {
  it("is worked out by the server, to the metre", () => {
    // One degree of latitude is about 111.195 km.
    expect(homeKm({ latitude: 50, longitude: 8 }, { latitude: 51, longitude: 8 })).toBeCloseTo(
      111.195,
      2,
    );
  });

  it("is unknown without a home location", () => {
    expect(homeKm(null, { latitude: 51, longitude: 8 })).toBeNull();
  });
});
