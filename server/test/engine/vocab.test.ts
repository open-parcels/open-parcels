import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordUnknown, reportKey } from "../../src/engine/vocab.js";
import { createTestContext, type TestContext } from "../helpers.js";

let context: TestContext;

beforeEach(async () => {
  context = await createTestContext();
});
afterEach(async () => {
  await context.close();
});

describe("reportKey", () => {
  it("keeps codes and drops what may be personal from free text (OP-106)", () => {
    expect(reportKey("express:AB-123456")).toBe("express:AB-123456");
    expect(reportKey("Delivered to Jane Example")).toBe("Delivered to");
    expect(reportKey("Ready for pickup")).toBe("Ready for pickup");
    expect(reportKey("Signed: J. Example")).toBe("Signed");
    expect(reportKey("Parcel 00340434000000000017 sorted")).toBe("Parcel # sorted");
    expect(reportKey("ARRIVED AT FACILITY")).toBe("ARRIVED AT FACILITY");
  });
});

describe("recordUnknown", () => {
  it("counts a new value reported by two writers at once, announcing it once (OP-033)", async () => {
    const { services } = context;
    const value = { provider: "fakepost", kind: "status", key: "MADE-UP" };
    await Promise.all([
      recordUnknown(services, value, services.logger),
      recordUnknown(services, value, services.logger),
    ]);
    const row = await services.db.selectFrom("unknown_vocab").selectAll().executeTakeFirst();
    expect(row?.count).toBe(2);
    const events = await services.db
      .selectFrom("outbox")
      .select("type")
      .where("type", "=", "vocab.unknown")
      .execute();
    expect(events).toHaveLength(1);
  });
});
