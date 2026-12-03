import { describe, expect, it } from "vitest";
import { BUILTIN_CARRIERS } from "../../src/engine/builtin-carriers.js";
import { contractSnapshot } from "../../src/engine/reconciler.js";
import { snapshot } from "../fakes/carriers.js";

/* OP-109: one contract over every built-in provider. */

describe("every built-in provider", () => {
  it.each(BUILTIN_CARRIERS.map((provider) => [provider.info.id, provider] as const))(
    "%s: a keyless provider's secret is null, and a tracking connection's first flow is not interactive",
    (_id, provider) => {
      if (provider.manifest.permissions.secrets.length === 0) {
        const secret = provider.info.secretSchema;
        expect(secret.safeParse(null).success).toBe(true);
        expect(secret.safeParse({}).success).toBe(false);
      }
      if (provider.info.connectionKinds.includes("tracking")) {
        const flows = provider.info.signInFlows.filter((flow) => flow.kinds.includes("tracking"));
        expect(flows[0]?.type ?? "none").not.toBe("interactive");
      }
    },
  );
});

describe("the snapshot contract in the core", () => {
  it("orders history newest first and keeps a pickup point only for a pickup", () => {
    const event = (at: string) => ({ at, status: null, rawStatus: at, location: null });
    const shown = contractSnapshot({
      ...snapshot({
        carrier: "fakepost",
        trackingNumber: "FPC1",
        status: "in_transit",
        rawStatus: "x",
      }),
      history: [event("2026-11-01T10:00:00.000Z"), event("2026-11-03T10:00:00.000Z")],
      pickup: false,
      pickupPoint: "Kiosk",
    });
    expect(shown.history.map((entry) => entry.at)).toEqual([
      "2026-11-03T10:00:00.000Z",
      "2026-11-01T10:00:00.000Z",
    ]);
    expect(shown.pickupPoint).toBeNull();
  });
});
