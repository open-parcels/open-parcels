import { describe, expect, it } from "vitest";
import {
  accepts,
  acceptingProviders,
  normalizedNumber,
  type Candidate,
} from "../../src/engine/accepts.js";
import { checkDigit, checkDigits, type CheckDigitFormat } from "../../src/provider/api.js";
import { builtinManifest } from "../manifests.js";
import type { ProviderManifest } from "../../src/provider/manifest.js";

function manifestAccepting(pattern: string | undefined, id = "demo"): ProviderManifest {
  return {
    ...builtinManifest("demo"),
    id,
    tracking: pattern === undefined ? undefined : { accepts: pattern },
  };
}

const S10_DE: CheckDigitFormat = {
  pattern: /^[A-Z]{2}(?<SerialNumber>\d{8})(?<CheckDigit>\d)DE$/u,
  checksum: { name: "s10", weightings: [8, 6, 4, 2, 3, 5, 9, 7], modulo: 11 },
};

function candidate(
  id: string,
  pattern: string,
  check?: (number: string) => boolean | null,
): Candidate {
  return {
    manifest: manifestAccepting(pattern, id),
    canTrack: true,
    canCheckNumber: check !== undefined,
    checkTrackingNumber: (number) => Promise.resolve(check?.(number) ?? null),
  };
}

describe("tracking.accepts", () => {
  it("normalises numbers", () => {
    expect(normalizedNumber(" rr 123 de ")).toBe("RR123DE");
    // Separators people and emails write are dropped too: patterns are written without them.
    expect(normalizedNumber("1z-999.aa/10 1")).toBe("1Z999AA101");
  });

  it("matches a number written with dashes, dots or slashes", () => {
    expect(accepts(manifestAccepting("AB[0-9]{6}"), "ab-123.45/6")).toBe(true);
  });

  it("takes nothing from a manifest without tracking", () => {
    expect(accepts(manifestAccepting(undefined), "RR473124829DE")).toBe(false);
  });

  it("matches the whole number only", () => {
    expect(accepts(manifestAccepting("\\d{4}"), "1234")).toBe(true);
    expect(accepts(manifestAccepting("\\d{4}"), "123456")).toBe(false);
  });

  it("refuses numbers longer than the cap", () => {
    expect(accepts(manifestAccepting(".*"), "1".repeat(41))).toBe(false);
  });

  it("checks a check digit with the kit", () => {
    expect(checkDigit("rr 473124829 de", S10_DE)).toBe(true);
    expect(checkDigit("RR473124828DE", S10_DE)).toBe(false);
    expect(checkDigit("12345", S10_DE)).toBeNull();
  });

  it("takes any fitting format, and says nothing when none fits", () => {
    const other = { ...S10_DE, pattern: /^(?<SerialNumber>\d{8})(?<CheckDigit>\d)$/u };
    expect(checkDigits("RR473124829DE", [other, S10_DE])).toBe(true);
    expect(checkDigits("RR473124828DE", [other, S10_DE])).toBe(false);
    expect(checkDigits("ABC", [other, S10_DE])).toBeNull();
  });

  it("lists accepting providers, best first, with their own check", async () => {
    const s10 = (number: string): boolean | null => checkDigits(number, [S10_DE]);
    let refusedCalls = 0;
    const list = [
      candidate("lookup", ".*"),
      candidate("other", "[A-Z]{2}\\d{9}[A-Z]{2}"),
      candidate("refuses", "[A-Z]{2}\\d{9}DE", () => false),
      candidate("post", "[A-Z]{2}\\d{9}DE", s10),
      candidate("none", "^$"),
      candidate("filtered", "\\d{12}", () => {
        refusedCalls += 1;
        return true;
      }),
    ];
    const found = await acceptingProviders({ listOn: () => list }, "rr 473124829 de");
    expect(found.map((item) => [item.providerId, item.checked, item.any])).toEqual([
      ["post", true, false],
      ["other", null, false],
      ["refuses", false, false],
      ["lookup", null, true],
    ]);
    // The pattern filters first: a provider it rules out is never called.
    expect(refusedCalls).toBe(0);
  });
});
