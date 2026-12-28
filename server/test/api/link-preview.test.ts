import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoCarrier } from "../../src/carriers/demo/index.js";
import { loadConfig } from "../../src/config.js";
import { snapshot } from "../../src/provider/snapshot.js";
import { registerBuiltin } from "../manifests.js";
import { createTestContext, type TestContext } from "../helpers.js";

const DISCORD = {
  "user-agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
};

describe("link previews for chat apps", () => {
  let ctx: TestContext;
  let webDir: string;

  beforeEach(async () => {
    ctx = await createTestContext({
      providers: [registerBuiltin(demoCarrier)],
      env: { OPENPARCELS_LINK_PREVIEWS: "true" },
    });
    webDir = mkdtempSync(path.join(tmpdir(), "open-parcels-web-"));
    writeFileSync(
      path.join(webDir, "index.html"),
      '<html><head><base href="%OPENPARCELS_BASE%">%OPENPARCELS_PREVIEW%</head></html>',
    );
  });
  afterEach(async () => {
    await ctx.close();
    rmSync(webDir, { recursive: true, force: true });
  });

  it("describes a parcel without the receiver, and signs its picture", async () => {
    const connection = await ctx.services.connections.create({
      provider: "demo",
      kind: "tracking",
      label: "Demo",
      config: {},
      secret: null,
    });
    await ctx.services.reconciler.ingest(connection.id, {
      snapshots: [
        snapshot({
          carrier: "demo",
          trackingNumber: "TEST0001",
          status: "in_transit",
          rawStatus: "On its way",
          sender: "Example Shop",
          receiver: "Jane Example, Example Street 1",
          items: [
            {
              title: "Example kettle",
              imageUrl: "https://shop.example.invalid/k.png",
              url: null,
              externalId: null,
              quantity: 1,
              price: null,
              currency: null,
            },
          ],
        }),
      ],
      complete: false,
    });
    const [parcel] = await ctx.services.db.selectFrom("parcels").select("id").execute();
    const app = await ctx.app({ webDir });
    const page = await app.inject({ url: `/parcels/${parcel?.id ?? ""}`, headers: DISCORD });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(
      'property="og:description" content="In transit · demo · from Example Shop · Example kettle"',
    );
    expect(page.body).not.toContain("Jane");
    const image = /property="og:image" content="([^"]+)"/.exec(page.body)?.[1] ?? "";
    expect(image).toMatch(/\/img\/preview\/parcels\/[0-9a-f-]{36}\.[\w-]{32}\.png$/);
    // Public, yet only with the signature: a made-up one is a plain 404.
    const forged = new URL(image).pathname.replace(/\.[\w-]{32}\.png$/, `.${"a".repeat(32)}.png`);
    expect((await app.inject({ url: forged })).statusCode).toBe(404);

    // Switched off (the default): links say nothing, and pictures already handed out are gone.
    await ctx.services.configSettings.patch({ OPENPARCELS_LINK_PREVIEWS: false });
    const off = await app.inject({ url: `/parcels/${parcel?.id ?? ""}`, headers: DISCORD });
    expect(off.body).toContain('property="og:title" content="Open Parcels"');
    expect(off.body).not.toContain("kettle");
    expect(off.body).not.toContain("/img/preview/");
    const { statusCode } = await app.inject({ url: new URL(image).pathname });
    expect(statusCode).toBe(404);
  });

  it("are off until switched on", () => {
    expect(loadConfig({}).linkPreviews).toBe(false);
  });

  it("gives an unknown parcel and other pages the generic preview", async () => {
    const app = await ctx.app({ webDir });
    const page = await app.inject({
      url: "/parcels/00000000-0000-4000-8000-000000000000",
      headers: DISCORD,
    });
    expect(page.body).toContain('property="og:title" content="Open Parcels"');
    expect(page.body).toContain("icon-192.png");
    const orders = await app.inject({ url: "/orders", headers: DISCORD });
    expect(orders.body).toContain('content="Orders – Open Parcels"');
  });
});
