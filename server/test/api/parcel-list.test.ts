import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";
import { waitingCarriers } from "../fakes/carriers.js";

let context: TestContext;
let app: App;
let headers: Record<string, string>;

beforeEach(async () => {
  // Carriers that take the made-up numbers added here (decision record 0008: no carrier picker).
  context = await createTestContext({ providers: waitingCarriers() });
  app = await context.app();
  const session = await signIn(context, app);
  headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
});
afterEach(async () => {
  await context.close();
});

interface Listed {
  readonly id: string;
  readonly display_name: string;
}

async function add(carrier: string, trackingNumber: string, label: string | null): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/parcels",
    headers,
    payload: { carrier, tracking_number: trackingNumber, label },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

async function patch(id: string, body: Record<string, unknown>): Promise<void> {
  const response = await app.inject({
    method: "PATCH",
    url: `/api/v1/parcels/${id}`,
    headers,
    payload: body,
  });
  expect(response.statusCode).toBe(200);
}

async function names(query: string): Promise<string[]> {
  const response = await app.inject({ url: `/api/v1/parcels?${query}`, headers });
  expect(response.statusCode, query).toBe(200);
  return response.json<Listed[]>().map((parcel) => parcel.display_name);
}

describe("the parcel list in SQL", () => {
  it("searches every word, sorts by a column and pages the sorted list", async () => {
    const book = await add("dhl_deutsche_post", "00340434161094000001", "Blue book");
    await add("hermes", "H0000000000000000001", "Red shoes");
    await add("dpd", "00000000000009", null);
    await patch(book, { manual_status: "delivered" });

    expect(await names("q=shoes")).toEqual(["Red shoes"]);
    expect(await names("q=BOOK%20blue")).toEqual(["Blue book"]);
    // "red" alone would match the status "delivered": a word of each parcel finds neither.
    expect(await names("q=book%20shoes")).toEqual([]);
    // The effective status and carrier are searched, and LIKE's own signs match only themselves.
    expect(await names("q=delivered")).toEqual(["Blue book"]);
    expect(await names("q=hermes")).toEqual(["Red shoes"]);
    expect(await names("q=%25")).toEqual([]);

    expect(await names("sort=name")).toEqual(["00000000000009", "Blue book", "Red shoes"]);
    expect(await names("sort=-name")).toEqual(["Red shoes", "Blue book", "00000000000009"]);
    expect(await names("sort=carrier&limit=2&offset=1")).toEqual(["00000000000009", "Red shoes"]);
    expect(await names("sort=-carrier&active=true")).toEqual(["Red shoes", "00000000000009"]);
    expect(await names("active=false")).toEqual(["Blue book"]);

    const bad = await app.inject({ url: "/api/v1/parcels?sort=tracking", headers });
    expect(bad.statusCode).toBe(400);
  });

  it("sorts the delivery column by arrival once delivered, else by the expected window", async () => {
    const early = await add("dhl_deutsche_post", "00340434161094000011", "Early");
    const late = await add("dhl_deutsche_post", "00340434161094000012", "Late");
    const coming = await add("dhl_deutsche_post", "00340434161094000013", "Coming");
    const db = context.services.db;
    const deliver = (id: string, at: string) =>
      db
        .updateTable("parcels")
        .set({ delivered: 1, delivered_at: at })
        .where("id", "=", id)
        .execute();
    await deliver(early, "2026-12-02T10:00:00.000Z");
    await deliver(late, "2026-12-07T12:40:00.000Z");
    await db
      .updateTable("parcels")
      .set({ expected_from: "2026-12-05T08:00:00.000Z" })
      .where("id", "=", coming)
      .execute();

    expect(await names("sort=-expected&active=false")).toEqual(["Late", "Early"]);

    // Marked delivered by hand, no carrier's time: dated and sorted by when it was marked.
    const marked = await add("dhl_deutsche_post", "00340434161094000014", "Marked");
    await db
      .updateTable("parcels")
      .set({ manual_status: "delivered", manual_at: "2026-12-05T09:00:00.000Z" })
      .where("id", "=", marked)
      .execute();
    expect(await names("sort=-expected&active=false")).toEqual(["Late", "Marked", "Early"]);
    const listed = await app.inject({
      url: "/api/v1/parcels?active=false&sort=-expected",
      headers,
    });
    const shown = listed.json<{ display_name: string; delivered_at: string | null }[]>();
    expect(shown.find((parcel) => parcel.display_name === "Marked")?.delivered_at).toBe(
      "2026-12-05T09:00:00.000Z",
    );
    expect(await names("sort=expected")).toEqual(["Early", "Coming", "Marked", "Late"]);
  });

  it("counts parcels on the way, delivered and archived, per carrier", async () => {
    const book = await add("dhl_deutsche_post", "00340434161094000002", "Book");
    const lamp = await add("dhl_deutsche_post", "00340434161094000003", "Lamp");
    await add("hermes", "H0000000000000000002", "Shoes");
    await patch(book, { manual_status: "delivered" });
    await patch(lamp, { archived: true });

    const response = await app.inject({ url: "/api/v1/parcels/counts", headers });
    expect(response.statusCode).toBe(200);
    const counts = response.json<Record<string, unknown>>();
    expect(counts).toMatchObject({
      active: 1,
      delivered: 1,
      archived: 1,
      carriers: [
        { carrier: "dhl_deutsche_post", parcels: 2 },
        { carrier: "hermes", parcels: 1 },
      ],
    });
  });
});
