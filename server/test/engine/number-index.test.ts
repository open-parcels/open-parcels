import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { findParcelByAnySpelling, findParcelByNumber } from "../../src/engine/identity.js";
import { createTestContext, type TestContext } from "../helpers.js";

let context: TestContext | undefined;
afterEach(async () => {
  await context?.close();
  context = undefined;
});

describe("finding a parcel by a number spelled another way (AU-1-19)", () => {
  it("uses the index on the normalised number, not a scan of every parcel", async () => {
    context = await createTestContext();
    const { db } = context.services;
    const compiled = db
      .selectFrom("parcels")
      .selectAll()
      .where(
        sql<string>`upper(replace(replace(replace(replace(${sql.ref("parcels.tracking_number")}, ' ', ''), '.', ''), '/', ''), '-', ''))`,
        "=",
        "MADEUP123",
      )
      .compile();
    const raw = await db.executeQuery<{ detail: string }>({
      ...compiled,
      sql: `explain query plan ${compiled.sql}`,
    });
    expect(raw.rows.map((row) => row.detail).join(" ")).toContain("parcels_number_normalised");
    // And the lookups still answer (nothing stored yet).
    await expect(findParcelByNumber(db, "made_up", "madeup-123")).resolves.toBeUndefined();
    await expect(findParcelByAnySpelling(db, "madeup 123")).resolves.toBeUndefined();
  });
});
