import { describe, expect, it } from "vitest";
import { snapshot } from "../../src/provider/snapshot.js";
import { ProviderError } from "../../src/provider/errors.js";
import { fetchResultSchema, guestAnswer, logRequestSchema } from "../../src/sandbox/answers.js";

describe("a sandboxed provider's answers (AU-1-92)", () => {
  const parcel = snapshot({
    carrier: "demo",
    trackingNumber: "TEST0001",
    status: "in_transit",
    rawStatus: "On its way",
  });

  it("takes an answer of the right shape, keeping keys the core does not know", () => {
    const answer = { snapshots: [{ ...parcel, extra: 1 }], complete: true };
    expect(guestAnswer(fetchResultSchema, answer, "track")).toEqual(answer);
  });

  it("refuses a wrong shape or an oversized one, naming where", () => {
    const wrong = { snapshots: [{ ...parcel, status: "teleported" }], complete: true };
    expect(() => guestAnswer(fetchResultSchema, wrong, "track")).toThrow(ProviderError);
    expect(() => guestAnswer(fetchResultSchema, wrong, "track")).toThrow(/snapshots\.0\.status/);
    const huge = { snapshots: [{ ...parcel, sender: "x".repeat(100_001) }], complete: true };
    expect(() => guestAnswer(fetchResultSchema, huge, "track")).toThrow(/sender/);
    expect(() => guestAnswer(fetchResultSchema, { complete: true }, "track")).toThrow(/snapshots/);
  });

  it("bounds what a guest logs", () => {
    const line = { level: "info", context: {}, message: "x".repeat(2_001) };
    expect(logRequestSchema.safeParse(line).success).toBe(false);
    expect(logRequestSchema.safeParse({ ...line, level: "error" }).success).toBe(false);
  });
});
