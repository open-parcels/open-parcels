import { afterEach, describe, expect, it } from "vitest";
import { FakeTailscale } from "../fake-tailscale.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";

/* A made-up tailnet; every name and key here is invented. */

const KEY = ["tskey", "auth", "madeUp0123456789"].join("-");

let context: TestContext;
afterEach(async () => {
  await context.close();
});

async function setUp(fake?: FakeTailscale) {
  context = await createTestContext(fake === undefined ? {} : { tailscaleEnv: fake.env() });
  const app = await context.app();
  const session = await signIn(context, app);
  return { app, headers: { cookie: session.cookie, "x-csrf-token": session.csrf } };
}

describe("/api/v1/tailscale", () => {
  it("explains that Tailscale is off without TS_STATE_DIR, and refuses changes", async () => {
    const { app, headers } = await setUp();
    const view = await app.inject({ url: "/api/v1/tailscale", headers });
    expect(view.json()).toMatchObject({ available: false, state_dir_set: false, status: null });
    const patch = await app.inject({
      method: "PATCH",
      url: "/api/v1/tailscale",
      headers,
      payload: { ssh: true },
    });
    expect(patch.statusCode).toBe(409);
    expect(patch.json()).toMatchObject({ error: "tailscale_unavailable" });
  });

  it("is for admins only: a write token can neither read nor change it", async () => {
    const { app } = await setUp(new FakeTailscale());
    const { token } = await context.services.auth.createToken("ha", ["read", "write"], null);
    const authorization = `Bearer ${token}`;
    const read = await app.inject({ url: "/api/v1/tailscale", headers: { authorization } });
    expect(read.statusCode).toBe(403);
    const write = await app.inject({
      method: "PATCH",
      url: "/api/v1/tailscale",
      headers: { authorization },
      payload: { publish: "off" },
    });
    expect(write.statusCode).toBe(403);
  });

  it("applies a change live and reports tailscale's refusal with its words", async () => {
    const fake = new FakeTailscale();
    const { app, headers } = await setUp(fake);
    await context.services.tailscale.start();
    const off = await app.inject({
      method: "PATCH",
      url: "/api/v1/tailscale",
      headers,
      payload: { publish: "off" },
    });
    expect(off.json()).toMatchObject({ published: "off", overridden: ["publish"] });

    const http = await app.inject({
      method: "PATCH",
      url: "/api/v1/tailscale",
      headers,
      payload: { publish: "public", serve_protocol: "http" },
    });
    expect(http.statusCode).toBe(400);
    expect(http.json()).toMatchObject({ error: "tailscale_invalid" });

    const bad = await app.inject({
      method: "PATCH",
      url: "/api/v1/tailscale",
      headers,
      payload: { extra_args: ["--reset"] },
    });
    expect(bad.statusCode).toBe(400);

    fake.failNext = { command: "set", message: "made-up refusal" };
    const refused = await app.inject({
      method: "PATCH",
      url: "/api/v1/tailscale",
      headers,
      payload: { ssh: true },
    });
    expect(refused.statusCode).toBe(502);
    expect(refused.json()).toMatchObject({
      error: "tailscale_failed",
      params: { detail: "made-up refusal" },
    });

    const reset = await app.inject({
      method: "DELETE",
      url: "/api/v1/tailscale/settings",
      headers,
    });
    expect(reset.json()).toMatchObject({ published: "tailnet", overridden: [] });
  });

  it("never returns an auth key", async () => {
    const fake = new FakeTailscale();
    fake.backend = "NeedsLogin";
    const { app, headers } = await setUp(fake);
    const signedIn = await app.inject({
      method: "POST",
      url: "/api/v1/tailscale/sign-in",
      headers,
      payload: { auth_key: KEY },
    });
    expect(signedIn.json()).toEqual({ login_url: null });
    const view = await app.inject({ url: "/api/v1/tailscale", headers });
    expect(view.body).not.toContain(KEY);
    expect(view.json()).toMatchObject({ status: { backend_state: "Running" } });
  });
});
