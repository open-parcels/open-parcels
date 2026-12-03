import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dueReturns } from "../../src/consumers/reminders.js";
import { createTestContext, type TestContext } from "../helpers.js";

let context: TestContext;

beforeEach(async () => {
  context = await createTestContext();
});
afterEach(async () => {
  await context.close();
});

async function addReturn(id: string, status: string, returnBy: string | null): Promise<void> {
  const now = "2026-11-01T00:00:00.000Z";
  const { db } = context.services;
  await db
    .insertInto("orders")
    .values({
      id: `o-${id}`,
      shop: "example",
      order_number: id,
      placed_at: null,
      status: null,
      created_at: now,
      updated_at: now,
    })
    .execute();
  await db
    .insertInto("returns")
    .values({
      id,
      order_id: `o-${id}`,
      external_ref: null,
      status,
      reason: null,
      return_by: returnBy,
      drop_off: "[]",
      cost_free: null,
      cost_amount: null,
      cost_currency: null,
      label_url: null,
      carrier: null,
      tracking_number: null,
      parcel_id: null,
      refund_amount: null,
      refund_currency: null,
      refund_status: null,
      created_at: now,
      updated_at: now,
    })
    .execute();
}

describe("the return reminder", () => {
  it("finds returns not handed in whose last day is near, from the morning on", async () => {
    await addReturn("today", "requested", "2026-11-18");
    await addReturn("soon", "label_created", "2026-11-20");
    await addReturn("later", "requested", "2026-11-21");
    await addReturn("over", "requested", "2026-11-17");
    await addReturn("sent", "in_transit", "2026-11-18");
    await addReturn("open", "requested", null);
    const at = (time: string) => dueReturns(context.services.db, new Date(time), "UTC");
    const found = await at("2026-11-18T09:00:00Z");
    expect(found.map((candidate) => candidate.key).sort()).toEqual([
      "return:soon:due:2026-11-20",
      "return:today:due:2026-11-18",
    ]);
    expect(await at("2026-11-18T08:59:00Z")).toEqual([]);
  });
});
