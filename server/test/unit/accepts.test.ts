import { describe, expect, it } from "vitest";
import {
  acceptance,
  acceptingProviders,
  combinedCheck,
  normalizedNumber,
  type Candidate,
} from "../../src/engine/accepts.js";
import { builtinManifest } from "../manifests.js";
import type { ProviderManifest } from "../../src/provider/manifest.js";

function withTracking(tracking: ProviderManifest["tracking"]): ProviderManifest {
  return { ...builtinManifest("demo"), tracking };
}

const S10_DE = withTracking({
  accepts: "[A-Z]{2}\\d{9}DE",
  checks_in_code: false,
  check_digits: [
    {
      name: "S10 (DE)",
      pattern: "^[A-Z]{2}(?<SerialNumber>\\d{8})(?<CheckDigit>\\d)DE$",
      checksum: { name: "s10" },
    },
  ],
});

const S10_CANDIDATE: Candidate = {
  manifest: { ...S10_DE, id: "post" },
  canTrack: true,
  checkTrackingNumber: () => Promise.resolve(null),
};

describe("tracking.accepts", () => {
  it("normalises numbers", () => {
    expect(normalizedNumber(" rr 123 de ")).toBe("RR123DE");
  });

  it("reads nothing into a manifest without tracking", () => {
    expect(acceptance(withTracking(undefined), "RR473124829DE")).toBeNull();
  });

  it("matches the whole number only", () => {
    const manifest = withTracking({ accepts: "\\d{4}", checks_in_code: false });
    expect(acceptance(manifest, "1234")).not.toBeNull();
    expect(acceptance(manifest, "123456")).toBeNull();
  });

  it("marks any-number services", () => {
    expect(acceptance(withTracking({ accepts: ".*", checks_in_code: false }), "X1")?.any).toBe(
      true,
    );
  });

  it("refuses numbers longer than the cap", () => {
    expect(
      acceptance(withTracking({ accepts: ".*", checks_in_code: false }), "1".repeat(41)),
    ).toBeNull();
  });

  it("checks the check digit", () => {
    expect(acceptance(S10_DE, "RR473124829DE")?.checked).toBe(true);
    expect(acceptance(S10_DE, "RR473124828DE")?.checked).toBe(false);
  });

  it("combines the check digit with the provider's own check", () => {
    expect(combinedCheck(true, null)).toBe(true);
    expect(combinedCheck(null, false)).toBe(false);
    expect(combinedCheck(true, false)).toBe(false);
    expect(combinedCheck(null, null)).toBeNull();
  });

  it("lists accepting providers, best first, with their own check", async () => {
    const candidate = (
      id: string,
      tracking: ProviderManifest["tracking"],
      check?: boolean | null,
    ): Candidate => ({
      manifest: { ...builtinManifest("demo"), id, tracking },
      canTrack: true,
      checkTrackingNumber: () => Promise.resolve(check ?? null),
    });
    const list = [
      candidate("lookup", { accepts: ".*", checks_in_code: false }),
      candidate("other", { accepts: "[A-Z]{2}\\d{9}[A-Z]{2}", checks_in_code: false }),
      candidate("own_check", { accepts: "[A-Z]{2}\\d{9}DE", checks_in_code: true }, false),
      { ...S10_CANDIDATE },
      candidate("none", { accepts: "^$", checks_in_code: false }),
    ];
    const found = await acceptingProviders({ list: () => list }, "rr 473124829 de");
    expect(found.map((item) => [item.providerId, item.checked])).toEqual([
      ["post", true],
      ["other", null],
      ["own_check", false],
      ["lookup", null],
    ]);
  });
});
