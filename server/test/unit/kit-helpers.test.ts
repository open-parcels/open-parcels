import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  RateLimitedError,
  SignInRejectedError,
  TransientError,
  UnexpectedResponseError,
} from "../../src/provider/errors.js";
import { ProviderHttp } from "../../src/provider/http.js";
import { readTables } from "../../src/provider/kit/html.js";
import { mergeSnapshots } from "../../src/provider/kit/merge.js";
import { BoundSession, bindingOf, oauthToken } from "../../src/provider/kit/oauth.js";
import { localDateTime, readClock, readDate } from "../../src/provider/kit/time.js";
import { RecheckLog } from "../../src/provider/kit/recheck.js";
import { trackBatches, trackEach } from "../../src/provider/kit/track.js";
import { weightKg } from "../../src/provider/kit/units.js";
import { postcodeSchema } from "../../src/provider/postcode.js";
import type { ParcelSnapshot } from "../../src/provider/snapshot.js";
import { snapshot } from "../fakes/carriers.js";

/* OP-110 … OP-114: the kit helpers the providers share instead of their own copies. */

interface Sent {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** An HTTP client that answers every request with `status` and `body`, recording what was sent. */
function answering(status: number, body: unknown): { http: ProviderHttp; sent: Sent[] } {
  const sent: Sent[] = [];
  const http = new ProviderHttp((hop) => {
    sent.push({
      url: hop.url.toString(),
      headers: hop.headers,
      body: hop.body === undefined ? "" : hop.body.toString(),
    });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return Promise.resolve({ status, headers: new Headers(), body: Buffer.from(text) });
  });
  return { http, sent };
}

const TOKEN_URL = new URL("https://auth.example-post.example/oauth/token");
// Made-up credentials, assembled from parts.
const GRANT = {
  grant_type: "client_credentials",
  client_id: "id",
  client_secret: ["made", "up"].join("-"),
};

describe("oauthToken (OP-110)", () => {
  it("posts the grant as a form and reads the tokens", async () => {
    const { http, sent } = answering(200, {
      access_token: "a1",
      refresh_token: "r1",
      expires_in: 300,
    });
    const tokens = await oauthToken(http, TOKEN_URL, { carrier: "Example Post", grant: GRANT });
    expect(tokens).toMatchObject({ accessToken: "a1", refreshToken: "r1", expiresInMs: 300_000 });
    expect(sent[0]?.body).toBe(new URLSearchParams(GRANT).toString());
    expect(sent[0]?.headers["accept"]).toBe("application/json");
  });

  it("sends JSON when asked", async () => {
    const { http, sent } = answering(200, { access_token: "a1" });
    const tokens = await oauthToken(http, TOKEN_URL, { carrier: "X", grant: GRANT, json: true });
    expect(tokens).toMatchObject({ refreshToken: null, expiresInMs: null });
    expect(JSON.parse(sent[0]?.body ?? "")).toEqual(GRANT);
    expect(sent[0]?.headers["content-type"]).toBe("application/json");
  });

  it.each([
    ["an OAuth refusal", 400, { error: "invalid_grant" }, SignInRejectedError],
    ["a listed status", 403, "Forbidden", SignInRejectedError],
    ["a 400 that names no refusal", 400, "<html>proxy</html>", TransientError],
    ["a server error", 503, "", TransientError],
    ["a 200 without a token", 200, { token_type: "bearer" }, UnexpectedResponseError],
    ["a 200 that is not JSON", 200, "<html>", UnexpectedResponseError],
  ])("%s", async (_name, status, body, error) => {
    const { http } = answering(status, body);
    const request = oauthToken(http, TOKEN_URL, { carrier: "X", grant: GRANT, refused: [403] });
    await expect(request).rejects.toBeInstanceOf(error);
  });

  it("names the refusal as told", async () => {
    const { http } = answering(401, { error: "invalid_client" });
    await expect(
      oauthToken(http, TOKEN_URL, { carrier: "X", grant: GRANT, refusedMessage: "No key." }),
    ).rejects.toThrow("No key.");
  });
});

describe("BoundSession (OP-110)", () => {
  const schema = z.object({ accessToken: z.string(), expiresAt: z.number() });
  function store(initial: unknown) {
    let current = initial;
    return {
      load: () => current,
      save: (value: unknown) => {
        current = value;
        return Promise.resolve();
      },
      current: () => current,
    };
  }

  it("stores the value with the binding and loads it for the same sign-in", async () => {
    const session = store(null);
    const bound = new BoundSession(session, schema, "refresh-1");
    expect(bound.load()).toBeNull();
    await bound.save({ accessToken: "a", expiresAt: 5 });
    expect(session.current()).toEqual({
      base: bindingOf("refresh-1"),
      accessToken: "a",
      expiresAt: 5,
    });
    expect(new BoundSession(session, schema, "refresh-1").load()).toEqual({
      accessToken: "a",
      expiresAt: 5,
    });
  });

  it.each([
    ["another sign-in's session", { base: bindingOf("other"), accessToken: "a", expiresAt: 5 }],
    ["a session without a binding", { accessToken: "a", expiresAt: 5 }],
    ["a session that does not fit", { base: bindingOf("refresh-1"), accessToken: 1 }],
    ["no object", "text"],
  ])("does not load %s", (_name, stored) => {
    expect(new BoundSession(store(stored), schema, "refresh-1").load()).toBeNull();
  });

  it("binds by a short one-way digest, never the value itself", () => {
    expect(bindingOf("refresh-1")).toMatch(/^[0-9a-f]{16}$/);
    expect(bindingOf("refresh-1")).not.toContain("refresh");
  });
});

const parcel = (trackingNumber: string, extra: Partial<ParcelSnapshot> = {}): ParcelSnapshot => ({
  ...snapshot({ carrier: "fakepost", trackingNumber, status: "in_transit", rawStatus: "x" }),
  ...extra,
});

describe("trackBatches (OP-111)", () => {
  it("asks plausible codes once, size at a time, and files answers under the code as tracked", async () => {
    const batches: (readonly string[])[] = [];
    const result = await trackBatches(
      ["ab1", "AB2", " ab1", "zz", "AB3"],
      { plausible: /^AB\d$/ },
      2,
      (codes) => {
        batches.push(codes);
        return Promise.resolve(
          new Map(
            codes.filter((code) => code !== "AB2").map((code) => [code, parcel(`X-${code}`)]),
          ),
        );
      },
    );
    expect(batches).toEqual([["AB1", "AB2"], ["AB3"]]);
    expect(result.snapshots.map((found) => [found.trackingNumber, found.externalRef])).toEqual([
      ["ab1", "X-AB1"],
      ["AB3", "X-AB3"],
    ]);
    expect(result.complete).toBe(false);
  });

  it("sends codes as given with a bare pattern, and stops at once on an error about the connection", async () => {
    let calls = 0;
    const run = trackBatches(["a1", "a2", "a3"], /^a\d$/, 1, () => {
      calls += 1;
      return Promise.reject(new RateLimitedError("slow down", 60));
    });
    await expect(run).rejects.toBeInstanceOf(RateLimitedError);
    expect(calls).toBe(1);
  });

  it("skips a code whose own answer fails and asks the rest (AU-3-1)", async () => {
    const asked: string[] = [];
    const result = await trackEach(["a1", "a2", "a3"], /^a\d$/, (code) => {
      asked.push(code);
      return code === "a1"
        ? Promise.reject(new TransientError("odd answer for this number"))
        : Promise.resolve(parcel(`X-${code}`));
    });
    expect(asked).toEqual(["a1", "a2", "a3"]);
    expect(result.snapshots.map((found) => found.trackingNumber)).toEqual(["a2", "a3"]);
    expect(result.asked).toEqual(["a2", "a3"]);
  });

  it("stops when several codes fail in a row, or every one did", async () => {
    let calls = 0;
    const down = trackEach(["a1", "a2", "a3", "a4", "a5"], /^a\d$/, () => {
      calls += 1;
      return Promise.reject(new TransientError("down"));
    });
    await expect(down).rejects.toBeInstanceOf(TransientError);
    expect(calls).toBe(3);
    await expect(
      trackEach(["a1"], /^a\d$/, () => Promise.reject(new TransientError("down"))),
    ).rejects.toBeInstanceOf(TransientError);
  });

  it("refuses a batch size below one", async () => {
    await expect(trackBatches(["a"], /a/, 0, () => Promise.resolve(new Map()))).rejects.toThrow(
      RangeError,
    );
  });
});

describe("mergeSnapshots (OP-113)", () => {
  const event = (at: string, rawStatus: string) => ({
    at,
    status: null,
    rawStatus,
    location: null,
  });
  const older = parcel("C1", {
    history: [event("2026-11-01T10:00:00.000Z", "Label")],
    weightKg: 2,
    sender: "Shop",
    expectedFrom: "2026-11-05T08:00:00.000Z",
    raw: { side: "a" },
  });
  const newer = parcel("C1", {
    status: "delivered",
    delivered: true,
    deliveredAt: "2026-11-04T10:00:00.000Z",
    history: [
      event("2026-11-01T10:00:00.000Z", "Label"),
      event("2026-11-04T10:00:00.000Z", "Delivered"),
    ],
    raw: { side: "b" },
  });

  it("lets the newest answer decide, fills listed fields and joins histories", () => {
    const merged = mergeSnapshots(
      [
        { backend: "a", parcel: older },
        { backend: "b", parcel: newer },
      ],
      ["weightKg", "sender", "expectedFrom"],
    );
    expect(merged).toMatchObject({
      status: "delivered",
      weightKg: 2,
      sender: "Shop",
      expectedFrom: null,
      raw: { a: { side: "a" }, b: { side: "b" } },
    });
    expect(merged?.history.map((e) => e.rawStatus)).toEqual(["Label", "Delivered"]);
  });

  it("keeps the deciding answer's own fields when they are not listed; the earlier wins a tie", () => {
    const merged = mergeSnapshots(
      [
        { backend: "a", parcel: older },
        { backend: "b", parcel: { ...older, raw: null, sender: null } },
      ],
      [],
    );
    expect(merged?.sender).toBe("Shop");
    expect(mergeSnapshots([], ["weightKg"])).toBeNull();
  });
});

describe("readTables options (OP-112)", () => {
  const page =
    '<h2>Events</h2><table class="t"><tr class="row"><th id="h">When</th><td headers="h">1 May<br>10:00</td>' +
    "<td><table><tr><td>inner</td></tr></table></td></tr><tr><td>after</td></tr></table><p>A  note</p>";

  it("rejects a nested table by default", () => {
    expect(() => readTables(page, "Example Post")).toThrow(UnexpectedResponseError);
  });

  it("reads nested tables, headings, attributes and paragraphs when asked", () => {
    const read = readTables(page, "Example Post", {
      nested: "allow",
      headings: ["h2"],
      paragraphs: true,
    });
    expect(read.tables.map((table) => table.rows)).toEqual([
      [["When", "1 May 10:00", ""], ["after"]],
      [["inner"]],
    ]);
    const outer = read.tables[0];
    expect(outer?.heading).toBe("events");
    expect(outer?.details[0]?.attrs.get("class")).toBe("row");
    expect(
      outer?.details[0]?.cells.map((cell) => [cell.header, cell.attrs.get("headers")]),
    ).toEqual([
      [true, undefined],
      [false, "h"],
      [false, undefined],
    ]);
    expect(read.paragraphs).toEqual(["A note"]);
  });

  it("collects no paragraphs unless asked", () => {
    expect(readTables("<p>x</p>", "X").paragraphs).toEqual([]);
  });
});

describe("time and unit helpers (OP-114)", () => {
  it.each([
    ["18.11.2026", "DMY", { year: 2026, month: 11, day: 18 }],
    ["1/2/2026", "MDY", { year: 2026, month: 1, day: 2 }],
    ["2026-11-18", "YMD", { year: 2026, month: 11, day: 18 }],
    ["18.11.26", "DMY", null],
    ["2026-11-18 10:00", "YMD", null],
  ] as const)("readDate %s (%s)", (value, order, expected) => {
    expect(readDate(value, order)).toEqual(expected);
  });

  it.each([
    ["14:30", { hour: 14, minute: 30, second: 0 }],
    ["9:05:07", { hour: 9, minute: 5, second: 7 }],
    ["12:15 AM", { hour: 0, minute: 15, second: 0 }],
    ["12:15 PM", { hour: 12, minute: 15, second: 0 }],
    ["1:00 p.m.", { hour: 13, minute: 0, second: 0 }],
    ["13:00 PM", null],
    ["noon", null],
  ])("readClock %s", (value, expected) => {
    expect(readClock(value)).toEqual(expected);
  });

  it("reads a date and a time as wall-clock time in the zone, across a clock change", () => {
    expect(localDateTime("29.03.2026", "03:30", "Europe/Berlin", "DMY")).toBe(
      "2026-03-29T01:30:00.000Z",
    );
    expect(localDateTime("11/18/2026", "2:30 PM", "America/Chicago", "MDY")).toBe(
      "2026-11-18T20:30:00.000Z",
    );
    expect(localDateTime("31.02.2026", "10:00", "Europe/Berlin", "DMY")).toBeNull();
    expect(localDateTime("18.11.2026", null, "Europe/Berlin", "DMY")).toBeNull();
  });

  it.each([
    [1500, "g", {}, 1.5],
    [2, "lb", { digits: 3 }, 0.907],
    [0, "kg", {}, null],
    [0, "kg", { positive: false }, 0],
    [Number.NaN, "kg", {}, null],
    [null, "g", {}, null],
  ] as const)("weightKg(%s %s)", (value, unit, options, expected) => {
    expect(weightKg(value, unit, options)).toBe(expected);
  });
});

describe("postcodeSchema (OP-114)", () => {
  it.each([
    [{}, " 75001 ", "75001"],
    [{ clean: "compact" as const, pattern: /^[1-9]\d{3}([A-Z]{2})?$/ }, "1234 ab", "1234AB"],
    [{ clean: "spaced" as const }, "sw1a   1aa", "SW1A 1AA"],
    [{ clean: "upper" as const }, " ab1 ", "AB1"],
  ])("cleans and checks %o", (options, value, expected) => {
    expect(postcodeSchema(options).parse(value)).toBe(expected);
  });

  it("refuses what does not fit, and keeps the pattern in the form's schema", () => {
    expect(postcodeSchema().safeParse("1").success).toBe(false);
    expect(postcodeSchema({ clean: "none" }).safeParse("750#1").success).toBe(false);
    expect(z.toJSONSchema(postcodeSchema())).toMatchObject({ pattern: "^[A-Z0-9 -]{3,10}$" });
  });
});

describe("RecheckLog", () => {
  it("asks forced codes first, whenever they were last asked; others only once due", () => {
    const log = RecheckLog.from({ A1: 1000, B2: 1000, C3: 0 });
    // Made-up codes; B2 and A1 were asked 500 ms ago, C3 long ago, D4 never.
    expect(log.due(["A1", "B2", "C3", "D4"], 1500, 1000)).toEqual(["C3", "D4"]);
    expect(log.due(["A1", "B2", "C3", "D4"], 1500, 1000, ["B2"])).toEqual(["B2", "C3", "D4"]);
    // A forced code that is not tracked is not asked.
    expect(log.due(["A1"], 1500, 1000, ["Z9"])).toEqual([]);
  });
});
