import { afterEach, describe, expect, it, vi } from "vitest";
import type { App } from "../../src/api/app.js";
import type { FetchLike } from "../../src/net/guarded-fetch.js";
import { MAX_PUSH_ENDPOINTS } from "../../src/push/endpoints.js";
import {
  createTestContext,
  OWNER_PASSWORD,
  READER_PASSWORD,
  signIn,
  type TestContext,
  type TestOptions,
} from "../helpers.js";
import { waitingCarriers } from "../fakes/carriers.js";

const ID = "made-up-install-id-0000000001";
const OTHER_ID = "made-up-install-id-0000000002";
const ENDPOINT = "https://push.example.test/upAbCdEf0123456789";
const PARCEL = { carrier: "dhl_deutsche_post", tracking_number: "00340434000000000002" };

let context: TestContext | undefined;
afterEach(async () => {
  context?.services.pushPinger.stop();
  await context?.close();
  context = undefined;
});

async function start(options: TestOptions = {}): Promise<{ ctx: TestContext; app: App }> {
  // Carriers that take the made-up numbers added here (decision record 0008: no carrier picker).
  const ctx = await createTestContext({ providers: waitingCarriers(), ...options });
  context = ctx;
  const app = await ctx.app();
  await signIn(ctx, app);
  return { ctx, app };
}

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

async function put(
  app: App,
  id: string,
  payload: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  const response = await app.inject({
    method: "PUT",
    url: `/api/v1/push/endpoints/${id}`,
    headers,
    payload: payload as Record<string, unknown>,
  });
  return { status: response.statusCode, body: response.body };
}

async function logIn(app: App, password: string): Promise<{ access: string; refresh: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/logins",
    payload: { password, name: "Made-up phone" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json<{ access_token: string; refresh_token: string }>();
  return { access: body.access_token, refresh: body.refresh_token };
}

describe("push endpoints", () => {
  it("are registered, replaced and removed by anyone while reading is open", async () => {
    const { ctx, app } = await start();
    expect((await put(app, ID, { endpoint: ENDPOINT, name: "Phone" })).status).toBe(204);
    const replaced = `${ENDPOINT}-new`;
    expect((await put(app, ID, { endpoint: replaced, name: "Phone 2" })).status).toBe(204);
    const rows = await ctx.services.pushEndpoints.list();
    expect(rows).toMatchObject([{ id: ID, endpoint: replaced, name: "Phone 2", login_id: null }]);

    const removed = await app.inject({ method: "DELETE", url: `/api/v1/push/endpoints/${ID}` });
    expect(removed.statusCode).toBe(204);
    expect(await ctx.services.pushEndpoints.list()).toEqual([]);
    const unknown = await app.inject({ method: "DELETE", url: `/api/v1/push/endpoints/${ID}` });
    expect(unknown.statusCode).toBe(204);
  });

  it("need a random installation id and an https endpoint", async () => {
    const { app } = await start();
    const body = { endpoint: ENDPOINT, name: "Phone" };
    expect((await put(app, "too-short", body)).status).toBe(400);
    expect((await put(app, "a".repeat(21), body)).status).toBe(400);
    expect((await put(app, "a".repeat(65), body)).status).toBe(400);
    expect((await put(app, `${ID.slice(0, -1)}.`, body)).status).toBe(400);
    expect((await put(app, "a".repeat(22), body)).status).toBe(204);
    for (const endpoint of [
      "http://push.example.test/up1",
      "ftp://push.example.test/up1",
      "not a url",
      `https://push.example.test/${"x".repeat(2048)}`,
    ]) {
      expect((await put(app, ID, { endpoint, name: "Phone" })).status, endpoint).toBe(400);
    }
    expect((await put(app, ID, { endpoint: ENDPOINT, name: "x".repeat(101) })).status).toBe(400);
  });

  it("are capped: a new one replaces the one updated longest ago (AU-1-21)", async () => {
    const { ctx, app } = await start();
    for (let index = 0; index < MAX_PUSH_ENDPOINTS; index += 1) {
      const id = `made-up-install-id-${String(index).padStart(10, "0")}`;
      await ctx.services.pushEndpoints.put({
        id,
        endpoint: ENDPOINT,
        name: "Phone",
        loginId: null,
      });
    }
    ctx.clock.advance(1000);
    const again = await put(app, "made-up-install-id-0000000000", {
      endpoint: ENDPOINT,
      name: "P",
    });
    expect(again.status).toBe(204);
    // Stale registrations cannot lock a real app out: the oldest untouched one makes room.
    const over = await put(app, "made-up-install-id-overthecap", { endpoint: ENDPOINT, name: "P" });
    expect(over.status).toBe(204);
    const ids = (await ctx.services.pushEndpoints.list()).map((row) => row.id);
    expect(ids).toHaveLength(MAX_PUSH_ENDPOINTS);
    expect(ids).toContain("made-up-install-id-overthecap");
    expect(ids).toContain("made-up-install-id-0000000000");
    expect(ids).not.toContain("made-up-install-id-0000000001");
  });

  it("need a login when reading needs one, and go with the login", async () => {
    const { ctx, app } = await start({ env: { OPENPARCELS_PASSWORD: READER_PASSWORD } });
    const body = { endpoint: ENDPOINT, name: "Phone" };
    expect((await put(app, ID, body)).status).toBe(401);

    const reader = await logIn(app, READER_PASSWORD);
    expect((await put(app, ID, body, bearer(reader.access))).status).toBe(204);
    const admin = await logIn(app, OWNER_PASSWORD);
    expect((await put(app, OTHER_ID, body, bearer(admin.access))).status).toBe(204);
    const rows = await ctx.services.pushEndpoints.list();
    expect(rows.every((row) => row.login_id !== null)).toBe(true);

    const out = await app.inject({
      method: "POST",
      url: "/api/v1/logins/logout",
      payload: { refresh_token: reader.refresh },
    });
    expect(out.statusCode).toBe(204);
    expect((await ctx.services.pushEndpoints.list()).map((row) => row.id)).toEqual([OTHER_ID]);

    await ctx.services.logins.deleteAll();
    expect(await ctx.services.pushEndpoints.list()).toEqual([]);
  });

  it("get an empty ping when a parcel changes", async () => {
    const fetchImpl = vi.fn<FetchLike>(() => Promise.resolve(new Response(null, { status: 201 })));
    const { ctx, app } = await start({ fetchImpl });
    ctx.services.pushPinger.start();
    const admin = await logIn(app, OWNER_PASSWORD);
    expect((await put(app, ID, { endpoint: ENDPOINT, name: "Phone" })).status).toBe(204);
    const added = await app.inject({
      method: "POST",
      url: "/api/v1/parcels",
      headers: bearer(admin.access),
      payload: PARCEL,
    });
    expect(added.statusCode).toBe(201);
    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalled();
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url?.href).toBe(ENDPOINT);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("{}");
    const headers = new Headers(init?.headers);
    expect(headers.get("ttl")).toBe("3600");
    expect(headers.get("urgency")).toBe("normal");
    expect(headers.get("content-type")).toBe("application/json");
    await vi.waitFor(async () => {
      const [row] = await ctx.services.pushEndpoints.list();
      expect(row?.last_ok_at).not.toBeNull();
    });
  });
});
