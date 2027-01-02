import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "../../src/api/app.js";
import { MAX_SOURCES, relinkSources } from "../../src/engine/sources.js";
import { missBackoffMs, pickLead } from "../../src/engine/source-answers.js";
import type { RegisteredProvider } from "../../src/engine/registry.js";
import { FakeWorld, fakeShop, fakeSource, scan, snapshot } from "../fakes/carriers.js";
import { OWNER_PASSWORD, createTestContext, signIn, type TestContext } from "../helpers.js";

/* Decision record 0008: every provider that accepts a number is asked. Every code is made up. */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let context: TestContext;
let app: App;
let headers: Record<string, string>;
let worlds: Map<string, FakeWorld>;

/** The scripted world of a source, made on first use. */
function world(name: string): FakeWorld {
  const known = worlds.get(name);
  if (known !== undefined) return known;
  const made = new FakeWorld();
  worlds.set(name, made);
  return made;
}

async function setUp(providers: () => RegisteredProvider[]) {
  worlds = new Map();
  context = await createTestContext({ providers: providers() });
  app = await context.app();
  const session = await signIn(context, app);
  headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
}

/** A carrier whose check digit is the last digit being even; a broader format; two any-number services. */
function standard(): RegisteredProvider[] {
  return [
    fakeSource("alpha", world("alpha"), {
      accepts: "AL[0-9]{6}",
      check: (code) => Number(code.at(-1)) % 2 === 0,
    }),
    fakeSource("beta", world("beta"), { accepts: "[A-Z]{2}[0-9]{6}" }),
    fakeSource("anyfree", world("anyfree"), { accepts: ".*" }),
    fakeSource("lookup", world("lookup"), {
      accepts: ".*",
      lookup: true,
      empty: ["AL000004"],
    }),
  ];
}

afterEach(async () => {
  await context.close();
});

async function add(trackingNumber: string, extra: Record<string, unknown> = {}) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/parcels",
    headers,
    payload: { tracking_number: trackingNumber, ...extra },
  });
  return response;
}

async function addLookupConnection(): Promise<string> {
  const connection = await context.services.connections.create({
    provider: "lookup",
    kind: "tracking",
    label: "Lookup",
    config: {},
    secret: null,
  });
  return connection.id;
}

async function links(parcelId: string) {
  return context.services.db
    .selectFrom("parcel_connections")
    .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
    .select([
      "connections.provider",
      "connections.id",
      "parcel_connections.rank",
      "parcel_connections.ignored",
      "parcel_connections.answer",
      "parcel_connections.misses",
      "parcel_connections.next_ask_at",
    ])
    .where("parcel_connections.parcel_id", "=", parcelId)
    .execute();
}

/** Asks every tracking connection now, as a due run would. */
async function runAll(): Promise<void> {
  for (const connection of await context.services.connections.list()) {
    await context.services.connections.requestRun(connection.id);
  }
  await context.services.scheduler.runDue();
}

const found = (
  provider: string,
  trackingNumber: string,
  status: "in_transit" | "out_for_delivery" | "delivered",
  history: ReturnType<typeof scan>[],
) => snapshot({ carrier: provider, trackingNumber, status, rawStatus: status, history });

describe("one number under two carriers (AU-1-68)", () => {
  it("files a lookup service's answer under both parcels", async () => {
    await setUp(standard);
    await addLookupConnection();
    // Two carriers' parcels with one number, as two accounts can list them.
    const first = await context.services.parcels.create({
      carrier: "alpha",
      trackingNumber: "AL000006",
      direction: "receiving",
      label: null,
    });
    const second = await context.services.parcels.create({
      carrier: "beta",
      trackingNumber: "AL000008",
      direction: "receiving",
      label: null,
    });
    await context.services.db
      .updateTable("parcels")
      .set({ tracking_number: "AL000006" })
      .where("id", "=", second.id)
      .execute();
    await context.services.relink();
    world("lookup").listing.push(
      found("lookup", "AL000006", "in_transit", [
        scan("2026-11-18T08:00:00Z", "Sorted", "in_transit"),
      ]),
    );
    await runAll();
    const statusOf = async (id: string) =>
      (await context.services.parcels.repository.get(id))?.status;
    expect([await statusOf(first.id), await statusOf(second.id)]).toEqual([
      "in_transit",
      "in_transit",
    ]);
  });
});

describe("asking every provider that accepts a number", () => {
  beforeEach(async () => {
    await setUp(standard);
  });

  it("links every accepting source with a connection, at once, without a carrier picker", async () => {
    const response = await add("al 123456", { carrier: "beta" });
    expect(response.statusCode).toBe(201);
    const parcel = response.json<{ id: string; carrier: string }>();
    // The carrier field of older clients is ignored: the check digit decides.
    expect(parcel.carrier).toBe("alpha");
    const linked = await links(parcel.id);
    expect(linked.map((link) => [link.provider, link.rank]).sort()).toEqual([
      ["alpha", 0],
      ["anyfree", 3],
      ["beta", 1],
    ]);
    // Asked on the very first run: no day of waiting for a fallback.
    await context.services.scheduler.runDue();
    for (const name of ["alpha", "beta", "anyfree"]) {
      expect(world(name).trackCalls, name).toEqual([["AL123456"]]);
    }
  });

  it("links a lookup service only once the user added its connection", async () => {
    const before = (await add("AL123458")).json<{ id: string }>();
    expect((await links(before.id)).map((link) => link.provider)).not.toContain("lookup");
    await addLookupConnection();
    // The next relink pass (after any run) adds it to parcels stored before.
    await relinkSources(context.services.db, context.services.registry, context.clock);
    expect((await links(before.id)).map((link) => link.provider)).toContain("lookup");
  });

  it("adds the other sources to a parcel stored before, on the next pass", async () => {
    const parcel = await context.services.parcels.create({
      carrier: "beta",
      trackingNumber: "AL123456",
      direction: "receiving",
      label: null,
    });
    // As stored before decision record 0008: one link, no check made.
    await context.services.db
      .deleteFrom("parcel_connections")
      .where("parcel_id", "=", parcel.id)
      .where("rank", "!=", 1)
      .execute();
    await context.services.db.deleteFrom("source_checks").execute();
    expect((await links(parcel.id)).map((link) => link.provider)).toEqual(["beta"]);
    const touched = await relinkSources(
      context.services.db,
      context.services.registry,
      context.clock,
    );
    expect(touched.size).toBe(2);
    expect((await links(parcel.id)).map((link) => link.provider).sort()).toEqual([
      "alpha",
      "anyfree",
      "beta",
    ]);
    // Checked once: the next pass leaves it be.
    expect(
      (await relinkSources(context.services.db, context.services.registry, context.clock)).size,
    ).toBe(0);
  });
});

describe("a provider that needs the recipient's postcode", () => {
  beforeEach(async () => {
    await setUp(() => [
      fakeSource("alpha", world("alpha"), { accepts: "AL[0-9]{6}" }),
      fakeSource("postal", world("postal"), { accepts: "AL[0-9]{6}", needsPostcode: true }),
    ]);
  });

  it("gets no connection of its own while Home has no postcode", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    expect((await links(parcel.id)).map((link) => link.provider)).toEqual(["alpha"]);
    const providers = (await context.services.connections.list()).map((c) => c.provider);
    expect(providers).not.toContain("postal");
  });

  it("is linked once Home has a postcode, on the next pass", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    await context.services.settings.setHome({
      latitude: 48.85,
      longitude: 2.35,
      label: null,
      postcode: "75001",
      country: "FR",
    });
    await context.services.relink();
    expect((await links(parcel.id)).map((link) => link.provider).sort()).toEqual([
      "alpha",
      "postal",
    ]);
  });
});

describe("a provider installed, updated or uninstalled", () => {
  it("links parcels to it at once and makes its connection due", async () => {
    await setUp(() => [fakeSource("alpha", world("alpha"), { accepts: "AL[0-9]{6}" })]);
    const parcel = (await add("AL123456")).json<{ id: string }>();
    expect((await links(parcel.id)).map((link) => link.provider)).toEqual(["alpha"]);
    // As an install or upload does: the registry gains the provider, nothing else is called.
    context.services.registry.set(fakeSource("beta", world("beta"), { accepts: "AL[0-9]{6}" }));
    await vi.waitFor(async () => {
      expect((await links(parcel.id)).map((link) => link.provider).sort()).toEqual([
        "alpha",
        "beta",
      ]);
    });
    // The pass that linked it has made beta's connection due by the time a queued one returns.
    await context.services.relink();
    await context.services.scheduler.runDue();
    expect(world("beta").trackCalls).toEqual([["AL123456"]]);
  });
});

describe("a provider whose pattern stops taking a number", () => {
  it("drops its link when it never found the parcel, keeps it unranked when it did", async () => {
    await setUp(() => [
      fakeSource("alpha", world("alpha"), { accepts: "AL[0-9]{6}" }),
      fakeSource("beta", world("beta"), { accepts: "AL[0-9]{6}" }),
      fakeSource("gamma", world("gamma"), { accepts: "AL[0-9]{6}" }),
    ]);
    const parcel = (await add("AL123456")).json<{ id: string }>();
    world("beta").listing.push(
      found("beta", "AL123456", "in_transit", [
        scan("2026-11-10T08:00:00Z", "Sorted", "in_transit"),
      ]),
    );
    await runAll();
    const gammaConnection = (await links(parcel.id)).find((link) => link.provider === "gamma")?.id;
    // A provider update tightens both patterns; the parcel is relinked at once.
    context.services.registry.set(fakeSource("beta", world("beta"), { accepts: "XB[0-9]{6}" }));
    context.services.registry.set(fakeSource("gamma", world("gamma"), { accepts: "XG[0-9]{6}" }));
    await vi.waitFor(async () => {
      expect((await links(parcel.id)).map((link) => link.provider).sort()).toEqual([
        "alpha",
        "beta",
      ]);
    });
    expect((await links(parcel.id)).find((link) => link.provider === "beta")?.rank).toBeNull();
    // The server made gamma's connection for this parcel alone; it goes with the link.
    const left = await context.services.connections.list();
    expect(left.some((connection) => connection.id === gammaConnection)).toBe(false);
  });
});

describe("a provider switched off (#33)", () => {
  const switchBeta = (on: boolean) =>
    app.inject({
      method: "PUT",
      url: "/api/v1/providers/switches",
      headers,
      payload: { ids: ["beta", "not_installed"], on },
    });
  const betaOf = async (url: string, pick: (body: unknown) => unknown) => {
    const list = pick((await app.inject({ url, headers })).json()) as Record<string, unknown>[];
    return list.find((item) => item["id"] === "beta");
  };

  it("is asked about no parcel, offered nowhere and still known; on again, it goes on", async () => {
    await setUp(standard);
    await add("AL123456");
    await runAll();
    const asked = world("beta").trackCalls.length;
    expect(asked).toBeGreaterThan(0);

    expect((await switchBeta(false)).statusCode).toBe(204);
    expect(await betaOf("/api/v1/carriers", (body) => body)).toMatchObject({
      name: expect.any(String) as string,
      switched_off: true,
    });
    expect(
      await betaOf("/api/v1/providers/installed", (body) => (body as { items: unknown }).items),
    ).toMatchObject({ switched_off: true });
    await add("AL222222");
    await runAll();
    expect(world("beta").trackCalls.length).toBe(asked);
    const connection = (await context.services.connections.list()).find(
      (entry) => entry.provider === "beta",
    );
    expect(connection).toMatchObject({ state: "idle", stateReason: "provider_switched_off" });

    expect((await switchBeta(true)).statusCode).toBe(204);
    await context.services.relink();
    await runAll();
    expect(world("beta").trackCalls.at(-1)).toEqual(expect.arrayContaining(["AL222222"]));
  });

  it("keeps its links, the owner's ticks and its connection", async () => {
    await setUp(standard);
    const { id } = (await add("AL123456")).json<{ id: string }>();
    await runAll();
    const { db } = context.services;
    const link = () =>
      db
        .selectFrom("parcel_connections")
        .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
        .select(["connections.id", "parcel_connections.ignored", "parcel_connections.misses"])
        .where("connections.provider", "=", "beta")
        .where("parcel_connections.parcel_id", "=", id)
        .executeTakeFirst();
    const connection = (await link())?.id ?? "";
    await db
      .updateTable("parcel_connections")
      .set({ ignored: 1, misses: 4 })
      .where("connection_id", "=", connection)
      .execute();
    await switchBeta(false);
    await context.services.relink();
    expect(await link()).toEqual({ id: connection, ignored: 1, misses: 4 });
    await switchBeta(true);
    await context.services.relink();
    expect(await link()).toEqual({ id: connection, ignored: 1, misses: 4 });
  });

  it("does not let a parcel nobody is asked about be archived as not found", async () => {
    await setUp(() => [fakeSource("beta", world("beta"), { accepts: "[A-Z]{2}[0-9]{6}" })]);
    const { id } = (await add("AL123456")).json<{ id: string }>();
    await runAll();
    const archived = async () => {
      const policy = { ...context.services.config.retention, notFoundArchiveDays: 30 };
      return (await context.services.parcels.applyRetention(policy)).notFoundArchived;
    };
    const state = async () =>
      context.services.db
        .selectFrom("parcels")
        .select("lookup_state")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
    expect((await state()).lookup_state).toBe("not_found");
    await switchBeta(false);
    await context.services.relink();
    context.clock.advance(40 * 24 * 60 * 60 * 1000);
    expect(await archived()).toBe(0);
    // On again, the 30 days start anew: the carrier gets its chance to answer.
    // The first login ended in those 40 days.
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/session",
      payload: { password: OWNER_PASSWORD },
    });
    const session = login.cookies.find((cookie) => cookie.name === "op_session")?.value ?? "";
    const csrf = login.json<{ csrf_token: string }>().csrf_token;
    headers = { cookie: `op_session=${session}`, "x-csrf-token": csrf };
    expect((await switchBeta(true)).statusCode).toBe(204);
    expect(await archived()).toBe(0);
    context.clock.advance(31 * 24 * 60 * 60 * 1000);
    expect(await archived()).toBe(1);
  });

  it("is neither probed by name, named by Check now, nor taken for a new connection", async () => {
    await setUp(standard);
    const { id } = (await add("AL123456")).json<{ id: string }>();
    await switchBeta(false);
    const check = await app.inject({
      method: "POST",
      url: `/api/v1/parcels/${id}/check`,
      headers,
    });
    expect(check.body).not.toContain("beta");
    expect(check.body).toContain("alpha");
    const probe = await app.inject({
      method: "POST",
      url: "/api/v1/lookups",
      headers,
      payload: { tracking_number: "AL123456", provider: "beta" },
    });
    expect(probe.json()).toMatchObject({ answers: [{ outcome: "no_connection" }] });
    const made = await app.inject({
      method: "POST",
      url: "/api/v1/connections",
      headers,
      payload: { provider: "beta", kind: "tracking", label: "beta", config: {} },
    });
    expect(made.statusCode).toBe(400);
    expect(made.json()).toMatchObject({ params: { reason: "provider_switched_off" } });
    expect(world("beta").trackCalls).toEqual([]);
  });

  it("is refused for providers that are not installed", async () => {
    await setUp(standard);
    const response = await app.inject({
      method: "PUT",
      url: "/api/v1/providers/switches",
      headers,
      payload: { ids: ["not_installed"], on: false },
    });
    expect(response.statusCode).toBe(404);
    expect(context.services.settings.providersOff.size).toBe(0);
  });
});

describe("the owner's order of lookup services", () => {
  it("ranks them in that order, re-ranks parcels when it changes, and shows them in it", async () => {
    await setUp(() => [
      fakeSource("alpha", world("alpha"), { accepts: "AL[0-9]{6}" }),
      fakeSource("look_a", world("look_a"), { accepts: ".*" }),
      fakeSource("look_b", world("look_b"), { accepts: ".*" }),
    ]);
    const parcel = (await add("AL123456")).json<{ id: string }>();
    const rank = async (provider: string) =>
      (await links(parcel.id)).find((link) => link.provider === provider)?.rank;
    // Unset: both rank as any-number services, the lead falls to the id.
    expect(await rank("look_a")).toBe(await rank("look_b"));
    const response = await app.inject({
      method: "PUT",
      url: "/api/v1/settings/lookup-order",
      headers,
      payload: { lookup_order: ["look_b"] },
    });
    expect(response.statusCode).toBe(200);
    expect(
      response.json<{ lookup_services: { id: string }[] }>().lookup_services.map((s) => s.id),
    ).toEqual(["look_b", "look_a"]);
    expect(await rank("look_b")).toBeLessThan((await rank("look_a")) ?? 0);
    // Never before a carrier.
    expect(await rank("alpha")).toBeLessThan((await rank("look_b")) ?? 0);
  });

  it("refuses an order naming a service twice", async () => {
    await setUp(standard);
    const response = await app.inject({
      method: "PUT",
      url: "/api/v1/settings/lookup-order",
      headers,
      payload: { lookup_order: ["lookup", "lookup"] },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe("a provider that tracks only with the user's own key", () => {
  it("gets no connection of its own, so the parcel is not linked to it", async () => {
    await setUp(() => [
      fakeSource("alpha", world("alpha"), { accepts: "AL[0-9]{6}" }),
      fakeSource("keyed", world("keyed"), { accepts: "AL[0-9]{6}", needsKey: true }),
    ]);
    const parcel = (await add("AL123456")).json<{ id: string }>();
    expect((await links(parcel.id)).map((link) => link.provider)).toEqual(["alpha"]);
    const connections = await context.services.connections.list();
    expect(connections.some((connection) => connection.provider === "keyed")).toBe(false);
  });
});

describe("a number nothing accepts", () => {
  it("is refused", async () => {
    await setUp(() => [fakeSource("alpha", world("alpha"), { accepts: "AL[0-9]{6}" })]);
    const response = await add("ZZ-NOT-A-CODE");
    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toBe("carrier_not_detected");
  });
});

describe("the cap on sources", () => {
  it(`links at most ${String(MAX_SOURCES)}, every specific carrier before any-number services`, async () => {
    await setUp(() => [
      ...Array.from({ length: MAX_SOURCES - 2 }, (_, index) => {
        const id = `carrier${String(index).padStart(2, "0")}`;
        return fakeSource(id, world(id), { accepts: "[0-9]{12}" });
      }),
      ...Array.from({ length: 5 }, (_, index) => {
        const id = `service${String(index)}`;
        return fakeSource(id, world(id), { accepts: ".*" });
      }),
    ]);
    const parcel = (await add("123456789012")).json<{ id: string }>();
    const linked = await links(parcel.id);
    expect(linked).toHaveLength(MAX_SOURCES);
    expect(linked.filter((link) => link.rank === 1)).toHaveLength(MAX_SOURCES - 2);
    expect(
      linked
        .filter((link) => link.rank === 3)
        .map((link) => link.provider)
        .sort(),
    ).toEqual(["service0", "service1"]);
  });
});

describe("per parcel, per source", () => {
  beforeEach(async () => {
    await setUp(standard);
  });

  it("never asks an unticked source again, keeps its scans, and asks it at once when ticked", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    world("beta").listing.push(
      found("beta", "AL123456", "in_transit", [
        scan("2026-11-10T08:00:00Z", "Sorted", "in_transit"),
      ]),
    );
    await runAll();
    const beta = (await links(parcel.id)).find((link) => link.provider === "beta");
    const patch = (ignored: boolean) =>
      app.inject({
        method: "PATCH",
        url: `/api/v1/parcels/${parcel.id}/sources/${beta?.id ?? ""}`,
        headers,
        payload: { ignored },
      });
    const response = await patch(true);
    expect(response.statusCode).toBe(200);
    const shown = response.json<{ connections: { provider: string; ignored: boolean }[] }>();
    expect(shown.connections.find((link) => link.provider === "beta")?.ignored).toBe(true);
    const asked = world("beta").trackCalls.length;
    context.clock.advance(DAY);
    await runAll();
    expect(world("beta").trackCalls.length).toBe(asked);
    const detail = await app.inject({ url: `/api/v1/parcels/${parcel.id}`, headers });
    expect(detail.json<{ history: { raw_status: string }[] }>().history).toHaveLength(1);

    expect((await patch(false)).statusCode).toBe(200);
    await context.services.scheduler.runDue();
    expect(world("beta").trackCalls.length).toBe(asked + 1);
  });

  it("refuses to untick a source that is not a tracking one, or not the parcel's", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/parcels/${parcel.id}/sources/no-such-connection`,
      headers,
      payload: { ignored: true },
    });
    expect(response.statusCode).toBe(404);
  });

  it("backs a source off after misses, doubling up to a day, and never unlinks it", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    await runAll();
    let beta = (await links(parcel.id)).find((link) => link.provider === "beta");
    expect(beta).toMatchObject({ answer: "not_found", misses: 1 });
    const calls = () => world("beta").trackCalls.length;
    const before = calls();
    // Held back for half an hour: a run before then does not ask it.
    context.clock.advance(HOUR / 4);
    await runAll();
    expect(calls()).toBe(before);
    context.clock.advance(HOUR / 4);
    await runAll();
    expect(calls()).toBe(before + 1);
    beta = (await links(parcel.id)).find((link) => link.provider === "beta");
    expect(beta?.misses).toBe(2);
    for (let miss = 0; miss < 10; miss += 1) {
      context.clock.advance(DAY);
      await runAll();
    }
    beta = (await links(parcel.id)).find((link) => link.provider === "beta");
    expect(beta?.misses).toBeGreaterThan(6);
    expect(Date.parse(beta?.next_ask_at ?? "") - context.clock.now().getTime()).toBe(DAY);
    // Found at last: the misses are forgotten.
    world("beta").listing.push(found("beta", "AL123456", "in_transit", []));
    context.clock.advance(DAY);
    await runAll();
    beta = (await links(parcel.id)).find((link) => link.provider === "beta");
    expect(beta).toMatchObject({ answer: "found", misses: 0, next_ask_at: null });
  });

  it("keeps an empty answer apart: linked, not found, nothing stored, nothing overridden", async () => {
    await addLookupConnection();
    const parcel = (await add("AL000004")).json<{ id: string }>();
    await runAll();
    const lookup = (await links(parcel.id)).find((link) => link.provider === "lookup");
    expect(lookup).toMatchObject({ answer: "empty", misses: 1 });
    let shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown?.lookup.state).toBe("not_found");
    expect(shown?.history).toEqual([]);

    world("beta").listing.push(
      found("beta", "AL000004", "in_transit", [
        scan("2026-11-10T08:00:00Z", "Sorted", "in_transit"),
      ]),
    );
    context.clock.advance(DAY);
    await runAll();
    shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown).toMatchObject({ status: "in_transit", lookup: { state: "found" } });
    expect(shown?.connections.find((link) => link.provider === "lookup")?.answer).toBe("empty");
  });
});

describe("forcing a lookup", () => {
  beforeEach(async () => {
    await setUp(standard);
  });

  const forcedOf = (name: string) => world(name).forcedCalls.at(-1) ?? [];

  it("forces a newly linked number once, then asks on the usual terms", async () => {
    await add("AL123456");
    await context.services.scheduler.runDue();
    expect(forcedOf("beta")).toEqual(["AL123456"]);
    context.clock.advance(HOUR);
    await runAll();
    expect(world("beta").trackCalls).toHaveLength(2);
    expect(forcedOf("beta")).toEqual([]);
  });

  it("makes Check now force every ticked source, held back or not, ran a moment ago or not", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    await runAll();
    const before = world("beta").trackCalls.length;
    // beta missed: it is held back for half an hour, and it ran a moment ago.
    const check = await app.inject({
      method: "POST",
      url: `/api/v1/parcels/${parcel.id}/check`,
      headers,
    });
    expect(check.json<{ checking: string[] }>().checking.length).toBeGreaterThan(0);
    await context.services.scheduler.runDue();
    expect(world("beta").trackCalls.length).toBe(before + 1);
    expect(forcedOf("beta")).toEqual(["AL123456"]);
    // Done: the next run (once due) is not forced, and beta is held back again.
    const link = (await links(parcel.id)).find((row) => row.provider === "beta");
    expect(link?.next_ask_at).not.toBeNull();
  });

  it("asks one source now, refusing unticked and unknown ones; a carrier's pause still holds", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    await runAll();
    const beta = (await links(parcel.id)).find((link) => link.provider === "beta");
    const ask = (connectionId: string) =>
      app.inject({
        method: "POST",
        url: `/api/v1/parcels/${parcel.id}/sources/${connectionId}/ask`,
        headers,
      });
    const before = world("beta").trackCalls.length;
    const alphaCalls = world("alpha").trackCalls.length;
    const response = await ask(beta?.id ?? "");
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ deferred_until: null });
    await context.services.scheduler.runDue();
    expect(world("beta").trackCalls.length).toBe(before + 1);
    expect(forcedOf("beta")).toEqual(["AL123456"]);
    expect(world("alpha").trackCalls.length).toBe(alphaCalls);

    expect((await ask("no-such-connection")).statusCode).toBe(404);
    const until = new Date(context.clock.now().getTime() + HOUR).toISOString();
    await context.services.db
      .updateTable("connections")
      .set({ backoff_until: until })
      .where("id", "=", beta?.id ?? "")
      .execute();
    expect((await ask(beta?.id ?? "")).json()).toEqual({ deferred_until: until });
    await app.inject({
      method: "PATCH",
      url: `/api/v1/parcels/${parcel.id}/sources/${beta?.id ?? ""}`,
      headers,
      payload: { ignored: true },
    });
    expect((await ask(beta?.id ?? "")).statusCode).toBe(400);
  });

  it("runs a source again soon when it asks for that (a service that answers later)", async () => {
    await add("AL123456");
    world("beta").askAgainInMs = 5 * 60_000;
    await runAll();
    const connection = (await context.services.connections.list()).find(
      (row) => row.provider === "beta",
    );
    const row = await context.services.db
      .selectFrom("connections")
      .select("next_run_at")
      .where("id", "=", connection?.id ?? "")
      .executeTakeFirstOrThrow();
    expect(Date.parse(row.next_run_at ?? "")).toBe(context.clock.now().getTime() + 5 * 60_000);
  });

  it("asks just-added numbers first, then those out for delivery, then the longest due (§7)", async () => {
    const numbers = ["AL000002", "AL000004", "AL000006", "AL000008"];
    for (const number of numbers) await add(number);
    await runAll();
    const { db } = context.services;
    const parcel = db.updateTable("parcels").set({ status: "out_for_delivery" });
    await parcel.where("tracking_number", "=", "AL000006").execute();
    for (const [number, next] of [
      ["AL000002", "2026-11-18T01:00:00.000Z"],
      ["AL000004", "2026-11-18T00:00:00.000Z"],
      ["AL000006", "2026-11-18T02:00:00.000Z"],
      ["AL000008", "2026-11-18T03:00:00.000Z"],
    ] as const) {
      await db
        .updateTable("parcel_connections")
        .set({ next_ask_at: next, ask_now: number === "AL000008" ? 1 : 0 })
        .where("parcel_id", "in", (eb) =>
          eb.selectFrom("parcels").select("id").where("tracking_number", "=", number),
        )
        .execute();
    }
    const beta = (await context.services.connections.list()).find((c) => c.provider === "beta");
    await context.services.runner.run(beta?.id ?? "");
    expect(world("beta").trackCalls.at(-1)).toEqual([
      "AL000008",
      "AL000006",
      "AL000004",
      "AL000002",
    ]);
  });

  it("says when each ticked source asks next", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    await runAll();
    const detail = await app.inject({ url: `/api/v1/parcels/${parcel.id}`, headers });
    const sources = detail.json<{
      connections: { provider: string; next_ask_at: string | null; answer: string | null }[];
    }>().connections;
    const beta = sources.find((link) => link.provider === "beta");
    const row = (await links(parcel.id)).find((link) => link.provider === "beta");
    // Missed, so held back: it asks at its connection's first run once that time has come.
    expect(beta?.answer).toBe("not_found");
    expect(Date.parse(beta?.next_ask_at ?? "")).toBeGreaterThanOrEqual(
      Date.parse(row?.next_ask_at ?? "x"),
    );
    expect(sources.every((link) => link.next_ask_at !== null)).toBe(true);
  });
});

describe("a number a shop owns (Amazon Logistics)", () => {
  beforeEach(async () => {
    await setUp(() => [
      fakeShop(world("shop"), { accepts: "DE[0-9]{10}" }),
      fakeSource("broad", world("broad"), { accepts: "[A-Z]{2}[0-9]{10}" }),
      fakeSource("lookup", world("lookup"), { accepts: ".*", lookup: true }),
    ]);
  });

  it("is filed under the shop and asked only by lookup services, not by look-alike carriers", async () => {
    await addLookupConnection();
    const response = await add("DE6183336371");
    expect(response.statusCode).toBe(201);
    const parcel = response.json<{ id: string; carrier: string }>();
    expect(parcel.carrier).toBe("fakeshop");
    expect((await links(parcel.id)).map((link) => link.provider)).toEqual(["lookup"]);
    // Other numbers of the broad format still go to that carrier.
    const other = (await add("FR6183336371")).json<{ carrier: string }>();
    expect(other.carrier).toBe("broad");
  });
});

describe("placeholder answers", () => {
  beforeEach(async () => {
    await setUp(() => [
      fakeSource("alpha", world("alpha"), { accepts: "AL[0-9]{6}" }),
      fakeSource("lookup", world("lookup"), {
        accepts: ".*",
        lookup: true,
        placeholders: ["^your package may not have been sent yet$", "^Enter the recipient's"],
      }),
    ]);
  });

  it("counts an answer of only placeholder scans as empty, and drops them from real ones", async () => {
    await addLookupConnection();
    const parcel = (await add("AL123456")).json<{ id: string }>();
    world("lookup").listing.push(
      found("lookup", "AL123456", "in_transit", [
        scan("2026-11-10T08:00:00Z", "Your package may not have been sent yet", "registered"),
        scan("2026-11-10T09:00:00Z", "Enter the recipient's postal code to track with GLS", null),
      ]),
    );
    await runAll();
    let shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown?.connections.find((link) => link.provider === "lookup")?.answer).toBe("empty");
    expect(shown?.lookup.state).toBe("not_found");
    expect(shown?.history).toEqual([]);

    world("lookup").listing = [
      found("lookup", "AL123456", "in_transit", [
        scan("2026-11-11T08:00:00Z", "Sorted", "in_transit"),
        scan("2026-11-10T08:00:00Z", "Your package may not have been sent yet", "registered"),
      ]),
    ];
    context.clock.advance(DAY);
    await runAll();
    shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown?.connections.find((link) => link.provider === "lookup")?.answer).toBe("found");
    expect(shown?.history.map((event) => event.raw_status)).toEqual(["Sorted"]);
  });
});

describe("merging: the carrier leads", () => {
  beforeEach(async () => {
    await setUp(standard);
  });

  it("lets the best source that found the parcel lead; others only add scans; nothing goes back", async () => {
    const parcel = (await add("AL123457")).json<{ id: string; carrier: string }>();
    // The check fails: a failed check never leads ahead of a specific format.
    expect(parcel.carrier).toBe("beta");
    world("anyfree").listing.push(
      found("anyfree", "AL123457", "out_for_delivery", [
        scan("2026-11-10T08:00:00Z", "Parcel sorted.", "in_transit"),
        scan("2026-11-12T08:00:00Z", "With the courier", "out_for_delivery"),
      ]),
    );
    await runAll();
    // Only the any-number service found it: it leads. The parcel stays filed under its carrier.
    let shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown).toMatchObject({ carrier: "beta", status: "out_for_delivery" });
    expect(shown?.connections.find((link) => link.lead)?.provider).toBe("anyfree");

    world("alpha").listing.push(
      found("alpha", "AL123457", "in_transit", [
        scan("2026-11-10T08:00:00Z", "parcel  sorted", "in_transit"),
        scan("2026-11-11T08:00:00Z", "In the hub", "in_transit"),
      ]),
    );
    context.clock.advance(DAY);
    await runAll();
    shown = await context.services.parcels.repository.get(parcel.id);
    // The carrier found it too: it leads now, even though its check failed (it is still more
    // specific than an any-number service). Its older word never takes the status back.
    expect(shown).toMatchObject({ carrier: "beta", status: "out_for_delivery" });
    expect(shown?.connections.find((link) => link.lead)?.provider).toBe("alpha");
    expect(shown?.connections.filter((link) => link.lead)).toHaveLength(1);
    // One "sorted" scan (the same moment and text, spelled differently), each scan with its source.
    expect(shown?.history.map((entry) => [entry.timestamp, entry.provider]).sort()).toEqual([
      ["2026-11-10T08:00:00.000Z", "anyfree"],
      ["2026-11-11T08:00:00.000Z", "alpha"],
      ["2026-11-12T08:00:00.000Z", "anyfree"],
    ]);
    const detail = await app.inject({ url: `/api/v1/parcels/${parcel.id}`, headers });
    const timeline = detail
      .json<{ timeline: { kind: string; provider: string | null }[] }>()
      .timeline.filter((entry) => entry.kind === "tracking");
    expect(timeline.map((entry) => entry.provider)).toEqual(["anyfree", "alpha", "anyfree"]);
  });

  it("keeps the lead's status when a follower reports a newer one", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    world("alpha").listing.push(
      found("alpha", "AL123456", "in_transit", [scan("2026-11-11T08:00:00Z", "Hub", "in_transit")]),
    );
    world("beta").listing.push(
      found("beta", "AL123456", "delivered", [scan("2026-11-12T08:00:00Z", "Done", "delivered")]),
    );
    await runAll();
    const shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown).toMatchObject({ carrier: "alpha", status: "in_transit" });
    expect(shown?.history.map((entry) => entry.raw_status).sort()).toEqual(["Done", "Hub"]);
  });
});

describe("source helpers", () => {
  it("doubles the miss backoff from half an hour up to a day", () => {
    expect(missBackoffMs(1)).toBe(HOUR / 2);
    expect(missBackoffMs(2)).toBe(HOUR);
    expect(missBackoffMs(3)).toBe(2 * HOUR);
    expect(missBackoffMs(7)).toBe(DAY);
    expect(missBackoffMs(500)).toBe(DAY);
  });

  it("picks the best ranked ticked tracking source that found the parcel", () => {
    const link = (
      connection_id: string,
      rank: number | null,
      answer: "found" | null,
      ignored = 0,
    ) => ({
      connection_id,
      provider: connection_id,
      kind: "tracking",
      ignored,
      answer,
      rank,
    });
    const links = [
      link("service", 3, "found"),
      link("carrier", 1, null),
      link("checked", 0, "found", 1),
      link("format", 2, "found"),
    ];
    expect(pickLead(links)?.connection_id).toBe("format");
    // The source whose answer is being applied counts as found.
    expect(pickLead(links, "carrier")?.connection_id).toBe("carrier");
    expect(pickLead([link("mail", 0, "found")].map((row) => ({ ...row, kind: "mail" })))).toBe(
      undefined,
    );
  });
});
