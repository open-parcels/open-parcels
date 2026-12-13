import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ALL_CARRIERS } from "../official-carriers.js";
import {
  acceptsEmptyConfig,
  linkUntrackedParcels,
  trackingConnectionIn,
} from "../../src/engine/linking.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* Linking parcels to their carrier's tracking connection. Every code is made up. */

let context: TestContext;

beforeEach(async () => {
  context = await createTestContext({ providers: ALL_CARRIERS });
});
afterEach(async () => {
  await context.close();
});

async function insertParcel(carrier: string, trackingNumber: string): Promise<string> {
  const id = crypto.randomUUID();
  const now = context.clock.now().toISOString();
  await context.services.db
    .insertInto("parcels")
    .values({
      id,
      carrier,
      tracking_number: trackingNumber,
      direction: "receiving",
      status: "registered",
      raw_status: null,
      delivered: 0,
      pickup: 0,
      label: null,
      first_seen_at: now,
      last_seen_at: now,
      updated_at: now,
    })
    .execute();
  return id;
}

/** Links parcels no connection follows to their carrier's connection, as the old app's import does. */
function linkUntracked() {
  const { db, registry, clock } = context.services;
  return linkUntrackedParcels(db, clock, trackingConnectionIn(db, registry, clock));
}

describe("linking untracked parcels", () => {
  it("links a parcel of every built-in carrier without throwing", async () => {
    const carriers = context.services.registry.list();
    for (const [index, provider] of carriers.entries()) {
      await insertParcel(provider.info.id, `TEST${String(index).padStart(6, "0")}`);
    }
    const result = await linkUntracked();

    for (const provider of carriers) {
      const connection = await context.services.db
        .selectFrom("connections")
        .select("id")
        .where("provider", "=", provider.info.id)
        .where("kind", "=", "tracking")
        .executeTakeFirst();
      // A fallback service is the user's own choice: never made on its own.
      // A postcode carrier (`needs_postcode`) waits for Home's postcode, which this test has none of.
      const creatable =
        provider.canTrack &&
        !provider.info.fallback &&
        provider.manifest.tracking?.needs_postcode !== true &&
        acceptsEmptyConfig(provider);
      expect(connection !== undefined, provider.info.id).toBe(creatable);
      expect(result.unlinkedCarriers.has(provider.info.id), provider.info.id).toBe(!creatable);
    }
    // Without Home's postcode, the postcode carriers wait for one.
    expect(result.unlinkedCarriers.has("gls")).toBe(true);
  });

  it("links a postcode carrier's parcel at once: Home's postcode stands in for its settings", async () => {
    await context.services.settings.setHome({
      latitude: 50,
      longitude: 8.27,
      label: null,
      postcode: "55120",
      country: "DE",
    });
    const parcelId = await insertParcel("gls", "TESTGLS000001");
    expect((await linkUntracked()).parcels).toBe(1);
    const link = await context.services.db
      .selectFrom("parcel_connections")
      .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
      .select("connections.provider")
      .where("parcel_id", "=", parcelId)
      .executeTakeFirst();
    expect(link?.provider).toBe("gls");
  });

  it("links a code added by hand for a postcode carrier to its tracking connection too", async () => {
    // GLS says `needs_postcode`: its connection is made only while Home has a postcode.
    await context.services.settings.setHome({
      latitude: 50,
      longitude: 8.27,
      label: null,
      postcode: "55120",
      country: "DE",
    });
    const parcel = await context.services.parcels.create({
      carrier: "gls",
      trackingNumber: "TESTGLS000002",
      direction: "receiving",
      label: null,
    });
    expect(parcel.connections.map((connection) => connection.provider)).toContain("gls");
  });
});
