// The interactive API reference: public, served from this server under the web UI's CSP.
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import { PAGE_HEADERS } from "../../src/api/web-ui.js";
import { createTestContext, READER_PASSWORD, type TestContext } from "../helpers.js";

let context: TestContext | undefined;
afterEach(async () => {
  await context?.close();
  context = undefined;
});

/** A server with a reader password: nothing but public routes answer without a login. */
async function start(): Promise<App> {
  context = await createTestContext({ env: { OPENPARCELS_PASSWORD: READER_PASSWORD } });
  return context.app();
}

describe("API reference page", () => {
  it("is public, loads only its own relative scripts, and keeps the web UI's headers", async () => {
    const app = await start();
    const page = await app.inject("/api/v1/docs");
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(page.headers["content-security-policy"]).toBe(PAGE_HEADERS["content-security-policy"]);
    expect(page.headers["x-frame-options"]).toBe("SAMEORIGIN");
    const scripts = [...page.body.matchAll(/<script\b([^>]*)>/gu)].map((match) => match[1]);
    expect(scripts).toEqual([' src="docs/scalar.js"', ' src="docs/init.js"']);
    // Scalar's legacy HTML API would mount a second, empty reference above `#api-reference`.
    expect(page.body).not.toContain('id="api-reference"');
    expect(page.body).toContain('<div id="open-parcels-api"></div>');
    // Without the slash the relative URLs resolve; with it the page redirects there.
    const slash = await app.inject("/api/v1/docs/");
    expect(slash.statusCode).toBe(302);
    expect(slash.headers.location).toBe("../docs");
  });

  it("serves the OpenAPI document without a login, declaring the bearer scheme", async () => {
    const app = await start();
    const doc = await app.inject("/api/v1/openapi.json");
    expect(doc.statusCode).toBe(200);
    expect(
      doc.json<{ components: { securitySchemes: Record<string, unknown> } }>().components
        .securitySchemes["bearer"],
    ).toEqual({ type: "http", scheme: "bearer" });
    // The data itself still needs the login.
    expect((await app.inject("/api/v1/parcels")).statusCode).toBe(401);
  });

  it("starts Scalar against the page's own base, with nothing sent to Scalar's services", async () => {
    const app = await start();
    const init = await app.inject("/api/v1/docs/init.js");
    expect(init.statusCode).toBe(200);
    expect(init.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    // Checked every time: a cached start script from before an update would leave the page blank.
    expect(init.headers["cache-control"]).toBe("no-cache");
    for (const setting of [
      'url: new URL("openapi.json", page).href',
      'servers: [{ url: new URL("../../", page).href',
      "withDefaultFonts: false",
      "telemetry: false",
      "agent: { disabled: true }",
      "persistAuth: false",
      "hideClientButton: true",
      'preferredSecurityScheme: "bearer"',
    ]) {
      expect(init.body).toContain(setting);
    }
    expect(init.body).not.toMatch(/https?:/u);
  });

  it("serves Scalar's build, gzipped when the browser takes it", async () => {
    const app = await start();
    const plain = await app.inject("/api/v1/docs/scalar.js");
    expect(plain.statusCode).toBe(200);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body).toContain("createApiReference");
    const packed = await app.inject({
      url: "/api/v1/docs/scalar.js",
      headers: { "accept-encoding": "gzip, br" },
    });
    expect(packed.headers["content-encoding"]).toBe("gzip");
    expect(packed.headers.vary).toBe("accept-encoding");
    expect(gunzipSync(packed.rawPayload).equals(plain.rawPayload)).toBe(true);
  });
});
