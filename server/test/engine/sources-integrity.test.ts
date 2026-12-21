import { sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import { migrateToLatest, openDatabase } from "../../src/db/database.js";
import { mergeDuplicateTrackingConnections } from "../../src/engine/connection-dedup.js";
import { foldParcel } from "../../src/engine/fold.js";
import { trackingConnectionIn } from "../../src/engine/linking.js";
import { singleFlight } from "../../src/engine/locks.js";
import { mergeParcel, type ParcelState } from "../../src/engine/merge.js";
import type { RegisteredProvider } from "../../src/engine/registry.js";
import { lookupStates, pickLead } from "../../src/engine/source-answers.js";
import { MAX_SOURCES, relinkSources } from "../../src/engine/sources.js";
import { RAW_PRESENTATION } from "../../src/parcels/repository.js";
import { repairOnStart } from "../../src/services.js";
import { FakeWorld, fakeSource, scan, snapshot } from "../fakes/carriers.js";
import { createTestContext, migrateBefore, signIn, type TestContext } from "../helpers.js";

/* Audit of decision record 0008: one parcel per number, status never backwards. Codes are made up. */

const HOUR = 60 * 60 * 1000;

let context: TestContext;
let app: App;
let headers: Record<string, string>;
let worlds: Map<string, FakeWorld>;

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

/** As in `sources.test.ts`: a checked carrier, a broader format, two any-number services. */
function standard(): RegisteredProvider[] {
  return [
    fakeSource("alpha", world("alpha"), {
      accepts: "AL[0-9]{6}",
      check: (code) => Number(code.at(-1)) % 2 === 0,
    }),
    fakeSource("beta", world("beta"), { accepts: "[A-Z]{2}[0-9]{6}" }),
    fakeSource("anyfree", world("anyfree"), { accepts: ".*" }),
    fakeSource("lookup", world("lookup"), { accepts: ".*", lookup: true }),
  ];
}

afterEach(async () => {
  await context.close();
});

async function add(trackingNumber: string) {
  return app.inject({
    method: "POST",
    url: "/api/v1/parcels",
    headers,
    payload: { tracking_number: trackingNumber },
  });
}

async function links(parcelId: string) {
  return context.services.db
    .selectFrom("parcel_connections")
    .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
    .select([
      "connections.provider",
      "connections.id",
      "connections.kind",
      "parcel_connections.rank",
      "parcel_connections.ignored",
      "parcel_connections.answer",
    ])
    .where("parcel_connections.parcel_id", "=", parcelId)
    .execute();
}

async function linkOf(parcelId: string, provider: string) {
  const link = (await links(parcelId)).find((row) => row.provider === provider);
  if (link === undefined) throw new Error(`${provider} is not linked`);
  return link;
}

async function runAll(): Promise<void> {
  for (const connection of await context.services.connections.list()) {
    await context.services.connections.requestRun(connection.id);
  }
  await context.services.scheduler.runDue();
}

async function parcelIdsWith(trackingNumber: string): Promise<string[]> {
  const rows = await context.services.db
    .selectFrom("parcels")
    .select("id")
    .where("tracking_number", "=", trackingNumber)
    .execute();
  return rows.map((row) => row.id);
}

/** A connection row of another kind, as an inbox or a shop is stored. */
async function addConnection(id: string, provider: string, kind: "mail" | "shop"): Promise<string> {
  const now = context.clock.now().toISOString();
  await context.services.db
    .insertInto("connections")
    .values({
      id,
      provider,
      kind,
      label: id,
      config: "{}",
      secret_blob: null,
      session_blob: null,
      state: "ok",
      state_reason: null,
      carrier_message: null,
      next_run_at: null,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return id;
}

const found = (
  provider: string,
  trackingNumber: string,
  status: "in_transit" | "out_for_delivery" | "delivered",
  history: ReturnType<typeof scan>[],
) => snapshot({ carrier: provider, trackingNumber, status, rawStatus: status, history });

describe("one parcel per number, whichever source leads", () => {
  beforeEach(async () => {
    await setUp(standard);
  });

  it("keeps the parcel's carrier when an any-number service leads, so an email or a second add finds it", async () => {
    const parcel = (await add("AL123457")).json<{ id: string; carrier: string }>();
    expect(parcel.carrier).toBe("beta");
    world("anyfree").listing.push(
      found("anyfree", "AL123457", "in_transit", [
        scan("2026-11-10T08:00:00Z", "Sorted", "in_transit"),
      ]),
    );
    await runAll();
    const shown = await context.services.parcels.repository.get(parcel.id);
    // Clients see the lead on the link; the carrier column is the parcel's identity.
    expect(shown?.carrier).toBe("beta");
    expect(shown?.connections.find((link) => link.lead)?.provider).toBe("anyfree");

    const inbox = await addConnection("inbox-1", "imap", "mail");
    await context.services.reconciler.ingest(inbox, {
      snapshots: [
        snapshot({
          carrier: "beta",
          trackingNumber: "AL123457",
          status: "out_for_delivery",
          rawStatus: "On its way to you today",
        }),
      ],
      complete: false,
    });
    expect(await parcelIdsWith("AL123457")).toEqual([parcel.id]);
    expect((await add("AL123457")).statusCode).toBe(409);
  });

  it("finds a parcel by any source linked to it, by the number however it is spelled", async () => {
    const parcel = (await add("AL123457")).json<{ id: string; carrier: string }>();
    expect(parcel.carrier).toBe("beta");
    // An email naming alpha, which is one of the parcel's sources but not its carrier.
    const inbox = await addConnection("inbox-1", "imap", "mail");
    await context.services.reconciler.ingest(inbox, {
      snapshots: [
        snapshot({
          carrier: "alpha",
          trackingNumber: "AL123457",
          status: "in_transit",
          rawStatus: "Shipped",
        }),
      ],
      complete: false,
    });
    expect(await parcelIdsWith("AL123457")).toEqual([parcel.id]);
    // A shop handing the parcel to one of its sources.
    const shop = await addConnection("shop-1", "someshop", "shop");
    await context.services.reconciler.ingest(shop, {
      snapshots: [
        snapshot({
          carrier: "someshop",
          trackingNumber: "ORDER-0001",
          status: "in_transit",
          rawStatus: "Shipped",
          handoff: { carrier: "anyfree", trackingNumber: "AL123457" },
        }),
      ],
      complete: false,
    });
    expect(await parcelIdsWith("AL123457")).toEqual([parcel.id]);
    expect(await parcelIdsWith("ORDER-0001")).toEqual([]);
    expect(
      await context.services.parcels.repository.findIdByTrackingNumber("alpha", "al-123 457"),
    ).toBe(parcel.id);
  });
});

describe("the status never goes backwards on its own", () => {
  beforeEach(async () => {
    await setUp(standard);
  });

  it("keeps Delivered when a better-ranked source finds the parcel later with an older status", async () => {
    const parcel = (await add("AL123457")).json<{ id: string }>();
    world("anyfree").listing.push(
      found("anyfree", "AL123457", "delivered", [
        scan("2026-11-12T08:00:00Z", "Delivered", "delivered"),
      ]),
    );
    await runAll();
    world("alpha").listing.push(
      found("alpha", "AL123457", "in_transit", [
        scan("2026-11-11T08:00:00Z", "Hub", "in_transit"),
        scan("2026-11-13T08:00:00Z", "Hub again", "in_transit"),
      ]),
    );
    // Delivered parcels are no longer asked; a source still answering is applied as it comes.
    const alpha = await linkOf(parcel.id, "alpha");
    await context.services.reconciler.ingest(
      alpha.id,
      { snapshots: world("alpha").listing, complete: false },
      [parcel.id],
    );
    const shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown).toMatchObject({ status: "delivered", delivered: true });
    expect(shown?.connections.find((link) => link.lead)?.provider).toBe("alpha");
  });

  const state = (status: ParcelState["status"], statusAt: string): ParcelState => ({
    direction: "receiving",
    status,
    rawStatus: status,
    statusAt,
    delivered: status === "delivered",
    deliveredAt: status === "delivered" ? statusAt : null,
    expectedFrom: null,
    expectedTo: null,
    pickup: false,
    pickupPoint: null,
    url: null,
    sender: null,
    receiver: null,
    weightKg: null,
  });

  it("refuses an older stage from all but the lead going on with its own story, newer scans or not", () => {
    const out = state("out_for_delivery", "2026-11-12T08:00:00.000Z");
    const back = found("alpha", "AL123456", "in_transit", [
      scan("2026-11-13T08:00:00Z", "Back at the hub", "in_transit"),
    ]);
    for (const authority of ["new_lead", "secondary"] as const) {
      expect(mergeParcel(out, back, authority).status, authority).toBe("out_for_delivery");
    }
    // The carrier's own missed delivery is back in transit (OP-022): open for the owner to decide.
    expect(mergeParcel(out, back, "carrier").status).toBe("in_transit");
    // Forward, or off the way (a problem), still moves it.
    const problem = snapshot({
      carrier: "alpha",
      trackingNumber: "AL123456",
      status: "problem",
      rawStatus: "Address unknown",
      history: [scan("2026-11-13T08:00:00Z", "Address unknown", "problem")],
    });
    expect(mergeParcel(out, problem, "new_lead").status).toBe("problem");
    const done = state("delivered", "2026-11-12T08:00:00.000Z");
    const returning = snapshot({
      carrier: "alpha",
      trackingNumber: "AL123456",
      status: "returning",
      rawStatus: "Back to the sender",
      history: [scan("2026-11-14T08:00:00Z", "Back to the sender", "returning")],
    });
    expect(mergeParcel(done, returning, "new_lead")).toMatchObject({
      status: "delivered",
      delivered: true,
    });
  });
});

describe("parcels stored before decision record 0008", () => {
  it("migration 0053 counts the links of found parcels as having found them", async () => {
    const { db } = openDatabase(":memory:");
    try {
      await migrateBefore(db, "0053");
      const at = "2026-12-01T00:00:00.000Z";
      for (const [id, provider, kind] of [
        ["c-track", "alpha", "tracking"],
        ["c-inbox", "imap", "mail"],
      ]) {
        await sql`insert into connections (id, provider, kind, label, config, state, created_at, updated_at)
          values (${id}, ${provider}, ${kind}, ${id}, '{}', 'ok', ${at}, ${at})`.execute(db);
      }
      for (const [id, number, lookup] of [
        ["p-found", "AL000002", "found"],
        ["p-missing", "AL000004", "not_found"],
      ]) {
        await sql`insert into parcels (id, carrier, tracking_number, direction, status,
            first_seen_at, last_seen_at, updated_at, lookup_state, lookup_since, lookup_checked_at)
          values (${id}, 'alpha', ${number}, 'receiving', 'in_transit', ${at}, ${at}, ${at},
            ${lookup}, ${at}, ${at})`.execute(db);
      }
      await sql`insert into parcel_connections (parcel_id, connection_id, role, last_seen_at)
        values ('p-found', 'c-track', 'primary', ${at}), ('p-found', 'c-inbox', 'mail', ${at}),
          ('p-missing', 'c-track', 'primary', ${at})`.execute(db);

      expect(await migrateToLatest(db)).toEqual([
        "0053-parcel-sources",
        "0054-ask-now",
        "0055-connection-reach",
        "0056-token-expiry-utc",
        "0057-live-stops-more",
        "0058-number-index",
        "0059-stored-times-and-raw",
      ]);
      const rows = await db
        .selectFrom("parcel_connections")
        .select(["parcel_id", "connection_id", "answer", "answered_at", "ignored", "misses"])
        .orderBy("parcel_id")
        .orderBy("connection_id")
        .execute();
      expect(rows).toEqual([
        {
          parcel_id: "p-found",
          connection_id: "c-inbox",
          answer: null,
          answered_at: null,
          ignored: 0,
          misses: 0,
        },
        {
          parcel_id: "p-found",
          connection_id: "c-track",
          answer: "found",
          answered_at: at,
          ignored: 0,
          misses: 0,
        },
        {
          parcel_id: "p-missing",
          connection_id: "c-track",
          answer: null,
          answered_at: null,
          ignored: 0,
          misses: 0,
        },
      ]);
    } finally {
      await db.destroy();
    }
  });

  it("ranks every unranked link at startup, however many parcels wait", async () => {
    await setUp(standard);
    const ids: string[] = [];
    for (let n = 0; n < 60; n += 1) {
      ids.push((await add(`AL${String(100000 + n * 2)}`)).json<{ id: string }>().id);
    }
    await context.services.db.updateTable("parcel_connections").set({ rank: null }).execute();
    await repairOnStart(context.services);
    const unranked = await context.services.db
      .selectFrom("parcel_connections")
      .select("parcel_id")
      .where("rank", "is", null)
      .execute();
    expect(unranked).toEqual([]);
    expect((await linkOf(ids[59] ?? "", "anyfree")).rank).toBe(3);
    expect((await linkOf(ids[59] ?? "", "alpha")).rank).toBe(0);
  });

  it("keeps a found parcel found while a ticked source has not answered yet", () => {
    const link = (connection_id: string, answer: "found" | "not_found" | null) => ({
      parcel_id: "p",
      connection_id,
      provider: connection_id,
      kind: "tracking",
      ignored: 0,
      answer,
      rank: 1,
    });
    const before = [{ id: "p", lookup_state: "found" }];
    expect(lookupStates([link("old", "not_found"), link("new", null)], before)).toEqual({
      found: [],
      notFound: [],
    });
    expect(lookupStates([link("old", "not_found"), link("new", "not_found")], before)).toEqual({
      found: [],
      notFound: ["p"],
    });
    // A parcel nobody found yet is not found as soon as one source says so.
    expect(
      lookupStates(
        [link("old", "not_found"), link("new", null)],
        [{ id: "p", lookup_state: "pending" }],
      ),
    ).toEqual({ found: [], notFound: ["p"] });
  });

  it("ranks a link without a rank below every ranked one", () => {
    const link = (connection_id: string, rank: number | null) => ({
      connection_id,
      provider: connection_id,
      kind: "tracking",
      ignored: 0,
      answer: "found" as const,
      rank,
    });
    expect(pickLead([link("a-old-service", null), link("carrier", 3)])?.connection_id).toBe(
      "carrier",
    );
  });
});

describe("concurrent passes", () => {
  beforeEach(async () => {
    await setUp(standard);
  });

  it("makes one tracking connection per provider however many ask at once", async () => {
    const { db, registry } = context.services;
    const connectionFor = trackingConnectionIn(db, registry, context.clock);
    const ids = await Promise.all([connectionFor("beta"), connectionFor("beta")]);
    expect(ids[0]).toBe(ids[1]);
    const rows = await db
      .selectFrom("connections")
      .select("id")
      .where("provider", "=", "beta")
      .execute();
    expect(rows).toHaveLength(1);
  });

  it("runs one pass at a time; callers meanwhile share one more pass", async () => {
    let runs = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pass = singleFlight(async () => {
      runs += 1;
      if (runs === 1) await gate;
      return runs;
    });
    const first = pass();
    const second = pass();
    const third = pass();
    release();
    expect(await Promise.all([first, second, third])).toEqual([1, 2, 2]);
    expect(runs).toBe(2);
  });

  it("keeps a link's tick, answer and rank when its connection merges into a twin", async () => {
    const { db } = context.services;
    const parcel = (await add("AL123456")).json<{ id: string }>();
    const other = (await add("AL123458")).json<{ id: string }>();
    const beta = await linkOf(parcel.id, "beta");
    const now = context.clock.now();
    const later = new Date(now.getTime() + HOUR).toISOString();
    await db
      .insertInto("connections")
      .values({
        id: "beta-twin",
        provider: "beta",
        kind: "tracking",
        label: "Beta again",
        config: "{}",
        secret_blob: null,
        session_blob: null,
        state: "ok",
        state_reason: null,
        carrier_message: null,
        next_run_at: null,
        auto_created: 1,
        created_at: later,
        updated_at: later,
      })
      .execute();
    const linked = {
      connection_id: "beta-twin",
      external_ref: null,
      role: "primary" as const,
      last_seen_at: later,
      ignored: 1,
      answer: "not_found" as const,
      answered_at: later,
      misses: 3,
      next_ask_at: later,
      rank: 1,
    };
    await db
      .insertInto("parcel_connections")
      .values([
        { ...linked, parcel_id: parcel.id },
        { ...linked, parcel_id: other.id },
      ])
      .execute();
    await db
      .deleteFrom("parcel_connections")
      .where("parcel_id", "=", other.id)
      .where("connection_id", "=", beta.id)
      .execute();

    expect(await mergeDuplicateTrackingConnections(db, context.clock)).toBe(1);
    // Unticked on either side stays unticked.
    expect(await linkOf(parcel.id, "beta")).toMatchObject({ id: beta.id, ignored: 1 });
    const moved = await db
      .selectFrom("parcel_connections")
      .selectAll()
      .where("parcel_id", "=", other.id)
      .where("connection_id", "=", beta.id)
      .executeTakeFirst();
    expect(moved).toMatchObject({
      ignored: 1,
      answer: "not_found",
      answered_at: later,
      misses: 3,
      next_ask_at: later,
      rank: 1,
    });
  });

  it("keeps a link's tick, answer and rank when its parcel folds into another", async () => {
    const { db } = context.services;
    const duplicate = (await add("AL123456")).json<{ id: string }>();
    const target = (await add("AL123458")).json<{ id: string }>();
    const alpha = await linkOf(duplicate.id, "alpha");
    await db
      .deleteFrom("parcel_connections")
      .where("parcel_id", "=", target.id)
      .where("connection_id", "=", alpha.id)
      .execute();
    await db
      .updateTable("parcel_connections")
      .set({ ignored: 1, answer: "found", misses: 0, rank: 0 })
      .where("parcel_id", "=", duplicate.id)
      .execute();
    await db.transaction().execute(async (trx) => {
      const rows = await trx
        .selectFrom("parcels")
        .selectAll()
        .where("id", "in", [duplicate.id, target.id])
        .execute();
      const from = rows.find((row) => row.id === duplicate.id);
      const into = rows.find((row) => row.id === target.id);
      if (from === undefined || into === undefined) throw new Error("parcels missing");
      await foldParcel(trx, { clock: context.clock, presentation: RAW_PRESENTATION }, from, into);
    });
    expect(await linkOf(target.id, "alpha")).toMatchObject({
      ignored: 1,
      answer: "found",
      rank: 0,
    });
    // Linked on both sides: unticked on either stays unticked.
    expect((await linkOf(target.id, "beta")).ignored).toBe(1);
  });

  it("does not fail a run whose relink pass throws", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    const beta = await linkOf(parcel.id, "beta");
    await sql`drop table source_checks`.execute(context.services.db);
    const outcome = await context.services.runner.run(beta.id);
    expect(outcome.ok).toBe(true);
  });
});

describe("sources, one by one", () => {
  beforeEach(async () => {
    await setUp(standard);
  });

  const patch = (parcelId: string, connectionId: string, ignored: boolean) =>
    app.inject({
      method: "PATCH",
      url: `/api/v1/parcels/${parcelId}/sources/${connectionId}`,
      headers,
      payload: { ignored },
    });

  it("applies an unticked source's answer that was already on its way only as scans", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    const beta = await linkOf(parcel.id, "beta");
    expect((await patch(parcel.id, beta.id, true)).statusCode).toBe(200);
    await context.services.reconciler.ingest(
      beta.id,
      {
        snapshots: [
          found("beta", "AL123456", "delivered", [
            scan("2026-11-12T08:00:00Z", "Delivered", "delivered"),
          ]),
        ],
        complete: false,
      },
      [parcel.id],
    );
    const shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown).toMatchObject({ status: "registered", delivered: false });
  });

  it("refuses to untick a source that is not a tracking one", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    const inbox = await addConnection("inbox-1", "imap", "mail");
    await context.services.db
      .insertInto("parcel_connections")
      .values({
        parcel_id: parcel.id,
        connection_id: inbox,
        external_ref: null,
        role: "mail",
        last_seen_at: context.clock.now().toISOString(),
      })
      .execute();
    const response = await patch(parcel.id, inbox, true);
    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toBe("invalid_request");
  });

  it("announces a tick as a parcel update", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    const beta = await linkOf(parcel.id, "beta");
    const updates = () =>
      context.services.db
        .selectFrom("outbox")
        .select("payload")
        .where("type", "=", "parcel.updated")
        .where("parcel_id", "=", parcel.id)
        .execute();
    const before = (await updates()).length;
    expect((await patch(parcel.id, beta.id, true)).statusCode).toBe(200);
    expect(await updates()).toHaveLength(before + 1);
  });

  it("unticking the lead hands the lead on and changes nothing else", async () => {
    const parcel = (await add("AL123456")).json<{ id: string; carrier: string }>();
    expect(parcel.carrier).toBe("alpha");
    world("alpha").listing.push(
      found("alpha", "AL123456", "out_for_delivery", [
        scan("2026-11-12T08:00:00Z", "With the courier", "out_for_delivery"),
      ]),
    );
    world("beta").listing.push(
      found("beta", "AL123456", "in_transit", [scan("2026-11-11T08:00:00Z", "Hub", "in_transit")]),
    );
    await runAll();
    const alpha = await linkOf(parcel.id, "alpha");
    expect((await patch(parcel.id, alpha.id, true)).statusCode).toBe(200);
    const shown = await context.services.parcels.repository.get(parcel.id);
    expect(shown).toMatchObject({
      carrier: "alpha",
      status: "out_for_delivery",
      lookup: { state: "found" },
    });
    expect(shown?.connections.find((link) => link.lead)?.provider).toBe("beta");
  });

  it("asks every ticked source on Check now, misses or not", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    await runAll();
    expect((await linkOf(parcel.id, "beta")).answer).toBe("not_found");
    const asked = world("beta").trackCalls.length;
    // Past "asked a minute ago", well within the half hour a miss holds the source back.
    context.clock.advance(2 * 60 * 1000);
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/parcels/${parcel.id}/check`,
      headers,
    });
    expect(response.statusCode).toBe(202);
    await context.services.scheduler.runDue();
    expect(world("beta").trackCalls.length).toBe(asked + 1);
  });

  it("does not link a lookup service the user disabled", async () => {
    const lookup = await context.services.connections.create({
      provider: "lookup",
      kind: "tracking",
      label: "Lookup",
      config: {},
      secret: null,
    });
    await context.services.db
      .updateTable("connections")
      .set({ state: "disabled" })
      .where("id", "=", lookup.id)
      .execute();
    const parcel = (await add("AL123456")).json<{ id: string }>();
    expect((await links(parcel.id)).map((link) => link.provider)).not.toContain("lookup");
  });

  it("ranks the sources again after the number changed", async () => {
    const parcel = (await add("AL123456")).json<{ id: string }>();
    expect((await linkOf(parcel.id, "alpha")).rank).toBe(0);
    await context.services.db
      .updateTable("parcels")
      .set({ tracking_number: "ZZ99" })
      .where("id", "=", parcel.id)
      .execute();
    await relinkSources(context.services.db, context.services.registry, context.clock);
    // Beta no longer takes the number and never found the parcel: its link goes. Alpha stays the
    // parcel's own carrier, ranked as one.
    expect((await links(parcel.id)).map((link) => link.provider)).not.toContain("beta");
    expect((await linkOf(parcel.id, "alpha")).rank).toBe(1);
    expect((await linkOf(parcel.id, "anyfree")).rank).toBe(3);
  });
});

describe("the cap on sources", () => {
  function crowded(): RegisteredProvider[] {
    return [
      ...Array.from({ length: MAX_SOURCES + 1 }, (_, index) => {
        const id = `carrier${String(index).padStart(2, "0")}`;
        return fakeSource(id, world(id), { accepts: "[0-9]{12}" });
      }),
      ...["zz_own", "extra0", "extra1", "extra2"].map((id) =>
        fakeSource(id, world(id), { accepts: "^$" }),
      ),
    ];
  }

  it("always keeps the parcel's own carrier", async () => {
    await setUp(crowded);
    const parcel = await context.services.parcels.create({
      carrier: "zz_own",
      trackingNumber: "123456789012",
      direction: "receiving",
      label: null,
    });
    const linked = await links(parcel.id);
    expect(linked).toHaveLength(MAX_SOURCES);
    expect(linked.map((link) => link.provider)).toContain("zz_own");
  });

  it("counts the links a parcel has against the cap", async () => {
    await setUp(crowded);
    const parcel = await context.services.parcels.create({
      carrier: "zz_own",
      trackingNumber: "123456789012",
      direction: "receiving",
      label: null,
    });
    const { db, registry } = context.services;
    // As linked before: its own carrier and three sources that no longer take the number (and
    // never found it: they go, and do not count against the cap).
    await db.deleteFrom("parcel_connections").where("parcel_id", "=", parcel.id).execute();
    await db.deleteFrom("source_checks").execute();
    const connectionFor = trackingConnectionIn(db, registry, context.clock);
    for (const provider of ["zz_own", "extra0", "extra1", "extra2"]) {
      const connectionId = await connectionFor(provider);
      if (connectionId === undefined) throw new Error(`no connection for ${provider}`);
      await db
        .insertInto("parcel_connections")
        .values({
          parcel_id: parcel.id,
          connection_id: connectionId,
          external_ref: null,
          role: "primary",
          last_seen_at: context.clock.now().toISOString(),
        })
        .execute();
    }
    await relinkSources(db, registry, context.clock);
    const linked = await links(parcel.id);
    expect(linked).toHaveLength(MAX_SOURCES);
    expect(linked.map((link) => link.provider)).toContain("zz_own");
  });
});
