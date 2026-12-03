import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import { ImageProxy, ImageProxyError } from "../../src/images/proxy.js";
import { FakeWorld, fakePost, fakeShop } from "../fakes/carriers.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";

let context: TestContext;
let app: App;
let headers: Record<string, string>;

beforeEach(async () => {
  const world = new FakeWorld();
  const post = fakePost(world);
  context = await createTestContext({
    providers: [
      {
        ...post,
        info: {
          ...post.info,
          logoUrl: "https://logos.example.test/post.svg",
          aliases: ["Fake Mail"],
        },
      },
      fakeShop(world),
    ],
  });
  app = await context.app();
  const session = await signIn(context, app);
  headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
});
afterEach(async () => {
  await context.close();
});

interface ListedCarrier {
  readonly id: string;
  readonly aliases: string[];
  readonly logo: string | null;
}

describe("provider logos", () => {
  it("lists aliases and a logo path hashed from its address, null without one", async () => {
    const carriers = (await app.inject({ url: "/api/v1/carriers", headers })).json<
      ListedCarrier[]
    >();
    const post = carriers.find((carrier) => carrier.id === "fakepost");
    const shop = carriers.find((carrier) => carrier.id === "fakeshop");
    expect(post?.aliases).toEqual(["Fake Mail"]);
    expect(post?.logo).toMatch(/^\/api\/v1\/carriers\/fakepost\/logo\?v=[0-9a-f]{12}$/);
    expect(shop).toMatchObject({ aliases: [], logo: null });
  });

  it("answers 404 for a provider without a logo or an unknown one", async () => {
    for (const id of ["fakeshop", "nosuch"]) {
      const response = await app.inject({ url: `/api/v1/carriers/${id}/logo` });
      expect(response.statusCode).toBe(404);
    }
  });
});

describe("the logo proxy", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>';
  const options = (svgAllowed: boolean) => ({
    secretKey: Buffer.alloc(32, 1),
    cacheDir: context.dataDir + `/logos-${String(svgAllowed)}`,
    logger: context.services.logger,
    svg: svgAllowed,
    resolve: () => Promise.resolve(["93.184.216.34"]),
    fetchImpl: () =>
      Promise.resolve(new Response(svg, { headers: { "content-type": "image/svg+xml" } })),
  });

  it("keeps an SVG logo only where SVG is allowed (served under a no-script policy)", async () => {
    const url = "https://logos.example.test/post.svg";
    const logos = new ImageProxy(options(true));
    await logos.keep(url);
    expect((await logos.cached(url))?.type).toBe("image/svg+xml");
    await expect(new ImageProxy(options(false)).keep(url)).rejects.toBeInstanceOf(ImageProxyError);
  });
});
