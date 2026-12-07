import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS } from "../../src/db/database.js";
import { Reconciler } from "../../src/engine/reconciler.js";
import { FakeWorld, fakePost, snapshot } from "../fakes/carriers.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* A carrier's proof-of-delivery photo behind an expiring address. Addresses are made up. */

let context: TestContext;

beforeEach(async () => {
  context = await createTestContext({ providers: [fakePost(new FakeWorld())] });
});
afterEach(async () => {
  await context.close();
});

const delivered = (photo: string) => ({
  ...snapshot({
    carrier: "fakepost",
    trackingNumber: "FPPHOTO0001",
    status: "delivered",
    rawStatus: "Delivered to letterbox",
  }),
  deliveryPhotoUrl: photo,
});

describe("the delivery photo", () => {
  it("is downloaded once, from the first address reported, and kept on the parcel", async () => {
    const kept: string[] = [];
    let failing = true;
    const reconciler = new Reconciler(
      context.services.db,
      context.services.bus,
      context.clock,
      context.services.logger,
      {
        keepPhoto: (url) => {
          if (failing) return Promise.reject(new Error("host down"));
          kept.push(url);
          return Promise.resolve();
        },
      },
    );
    const connection = await context.services.connections.create({
      provider: "fakepost",
      kind: "account",
      label: "account",
      config: {},
      secret: null,
    });
    const first = "https://photos.example.test/imageId-1?X-Amz-Signature=a";
    // A failed download is tried again on the next run.
    await reconciler.ingest(connection.id, { snapshots: [delivered(first)], complete: true });
    const stored = () =>
      context.services.db.selectFrom("parcels").select(["id", "delivery_photo_ref"]).execute();
    expect((await stored())[0]?.delivery_photo_ref).toBeNull();
    failing = false;
    await reconciler.ingest(connection.id, { snapshots: [delivered(first)], complete: true });
    // The carrier signs the same photo anew on every page; the first address stays.
    await reconciler.ingest(connection.id, {
      snapshots: [delivered("https://photos.example.test/imageId-1?X-Amz-Signature=b")],
      complete: true,
    });
    expect(kept).toEqual([first]);
    const [parcel] = await stored();
    expect(parcel?.delivery_photo_ref).toBe(first);
    const shown = await context.services.parcels.repository.get(parcel?.id ?? "");
    expect(shown?.delivery_photo).toBe(`/api/v1/parcels/${parcel?.id ?? ""}/delivery-photo`);
  });
});

describe("migration 0044", () => {
  it("drops a lazy-load stand-in kept as the photo, so the next run keeps the real one", async () => {
    const kept: string[] = [];
    const reconciler = new Reconciler(
      context.services.db,
      context.services.bus,
      context.clock,
      context.services.logger,
      { keepPhoto: (url) => (kept.push(url), Promise.resolve()) },
    );
    const connection = await context.services.connections.create({
      provider: "fakepost",
      kind: "account",
      label: "account",
      config: {},
      secret: null,
    });
    const grey = "https://images.example.test/images/G/01/x-locale/common/grey-pixel.gif";
    const real = "https://photos.example.test/imageId-2?X-Amz-Signature=b";
    await reconciler.ingest(connection.id, { snapshots: [delivered(grey)], complete: true });
    const migration = MIGRATIONS["0044-placeholder-delivery-photos"];
    if (migration === undefined) throw new Error("migration 0044 is missing");
    await migration.up(context.services.db);
    await reconciler.ingest(connection.id, { snapshots: [delivered(real)], complete: true });
    const rows = await context.services.db
      .selectFrom("parcels")
      .select("delivery_photo_ref")
      .execute();
    expect(rows[0]?.delivery_photo_ref).toBe(real);
    expect(kept).toEqual([grey, real]);
  });
});

describe("the last change", () => {
  it("moves when a run changes the parcel, not when it sees it as it was", async () => {
    const reconciler = new Reconciler(
      context.services.db,
      context.services.bus,
      context.clock,
      context.services.logger,
    );
    const connection = await context.services.connections.create({
      provider: "fakepost",
      kind: "account",
      label: "account",
      config: {},
      secret: null,
    });
    const updatedAt = async () =>
      (await context.services.db.selectFrom("parcels").select("updated_at").executeTakeFirst())
        ?.updated_at;
    const photo = "https://photos.example.test/imageId-3?X-Amz-Signature=c";
    await reconciler.ingest(connection.id, { snapshots: [delivered(photo)], complete: true });
    const first = await updatedAt();
    context.clock.advance(60_000);
    await reconciler.ingest(connection.id, { snapshots: [delivered(photo)], complete: true });
    expect(await updatedAt()).toBe(first);
    context.clock.advance(60_000);
    const moved = { ...delivered(photo), rawStatus: "Delivered to neighbour" };
    await reconciler.ingest(connection.id, { snapshots: [moved], complete: true });
    expect(await updatedAt()).not.toBe(first);
  });
});
