import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../../src/api/app.js";
import type { SandboxFiles } from "../../src/sandbox/providers.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";
import { FakeRemote, serveRealIndex } from "./fake-remote.js";

/** Installed code end to end: a made-up provider and consumer, run in real sandboxes. */

const SERVER = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const REPO = "https://github.com/example/op-code";
const V1 = "1".repeat(40);
const V2 = "2".repeat(40);

const MANIFEST = {
  schema: 1,
  id: "extra_post",
  name: "Extra Post",
  countries: ["DE"],
  provides: { connections: ["tracking"], live: false, fallback: false },
  permissions: {
    network: [{ host: "api.extra.example", reason: "Tracking." }],
    image_hosts: [],
    secrets: [],
    session: false,
    user_agent: false,
  },
};
/** Also tries to read a file it may not and to open a socket; both must fail. */
const CODE = `
import { readFileSync } from "node:fs";
import { z } from "zod";
import { defineCarrier, snapshot, trackEach } from "open-parcels/provider";
const refused = (run) => { try { run(); return "allowed"; } catch (error) { return error.code; } };
export default defineCarrier({
  id: "extra_post",
  configSchema: z.looseObject({ region: z.string().default("de") }),
  secretSchema: z.null(),
  signIn: { type: "none" },
  http: { limits: { "api.extra.example": { intervalMs: 10, burst: 99 } } },
  track: (context, codes) => trackEach(codes, /^X/, async (code) => {
    const answer = await context.http.request(new URL("https://api.extra.example/" + code));
    const net = await fetch("https://api.extra.example/").then(() => "allowed", () => "refused");
    return snapshot({ carrier: "extra_post", trackingNumber: code, status: "in_transit",
      rawStatus: [answer.body, context.config.region, refused(() => readFileSync("/etc/hostname")), net].join(" ") });
  }),
});
`;
const CONSUMER = `
const post = async (args, broker) => {
  await broker.request("http", { url: args.config.url, method: "POST", headers: {}, body: args.message.title });
  return { kind: "ok" };
};
export default {
  describe: async () => ({ config: { type: "object", properties: { url: { type: "string" } } } }),
  deliver: post,
  test: post,
};
`;

let files: SandboxFiles;
let root: string;
let remote: FakeRemote;
let context: TestContext;
let app: App;
let headers: Record<string, string>;

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "open-parcels-installed-"));
  const dist = path.join(root, "dist");
  const out = (name: string): string => path.join(dist, "sandbox", `${name}.js`);
  for (const name of ["child", "installed-guest"]) {
    await build({
      entryPoints: [path.join(SERVER, "src", "sandbox", `${name}.ts`)],
      outfile: out(name),
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node26",
      banner: {
        js: "import { createRequire as __openParcelsRequire } from 'node:module'; const require = __openParcelsRequire(import.meta.url);",
      },
      logLevel: "warning",
    });
  }
  const resolver = createRequire(path.join(SERVER, "package.json"));
  cpSync(
    resolver.resolve("open-parcels-rules/bundle.json"),
    path.join(dist, "sandbox", "bundle.json"),
  );
  cpSync(path.join(SERVER, "package.json"), path.join(dist, "package.json"));
  files = {
    child: pathToFileURL(out("child")),
    guest: pathToFileURL(out("child")),
    installedGuest: pathToFileURL(out("installed-guest")),
    readable: [root],
  };
}, 60_000);
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function serve(commit: string, manifest: object, code: string | null): void {
  const raw = `https://raw.githubusercontent.com/example/op-code/${commit}`;
  remote.json(`${raw}/open-parcels-repo.json`, {
    schema: 1,
    providers: [{ id: "extra_post", kind: "code", folder: "providers/extra_post" }],
  });
  remote.json(`${raw}/providers/extra_post/open-parcels-provider.json`, manifest);
  if (code !== null) remote.files.set(`${raw}/providers/extra_post/provider.mjs`, code);
}

const tags = (...commits: string[]): void => {
  remote.json(
    "https://api.github.com/repos/example/op-code/tags?per_page=100",
    commits.map((sha, index) => ({ name: `v1.0.${String(index)}`, commit: { sha } })),
  );
};

beforeEach(async () => {
  remote = new FakeRemote();
  serveRealIndex(remote);
  tags(V1);
  serve(V1, MANIFEST, CODE);
  remote.files.set("https://api.extra.example/X1000", "from the carrier");
  context = await createTestContext({ fetchImpl: remote.fetch, sandboxFiles: files });
  app = await context.app();
  const session = await signIn(context, app);
  headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
});
afterEach(async () => {
  await context.close();
});

const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
  app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
const INSTALL = { url: REPO, kind: "provider", id: "extra_post", source: "url" };
interface Item {
  id: string;
  version: string | null;
  previous_version: string | null;
  auto_update: boolean;
  update: { adds: string[] } | null;
}
const installed = async (id: string): Promise<Item | undefined> =>
  (await call("GET", "/api/v1/providers/installed"))
    .json<{ items: Item[] }>()
    .items.find((item) => item.id === id);

/** A tar of `files`, as `tar -cz` writes it. */
function archive(entries: Readonly<Record<string, string>>): string {
  const blocks = Object.entries(entries).flatMap(([name, body]) => {
    const header = Buffer.alloc(512);
    header.write(`item/${name}`, 0);
    header.write(`${Buffer.byteLength(body).toString(8).padStart(11, "0")} `, 124);
    header.write("0", 156);
    const data = Buffer.alloc(Math.ceil(Buffer.byteLength(body) / 512) * 512);
    data.write(body);
    return [header, data];
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)])).toString("base64");
}

describe("installed code", () => {
  it("runs a provider in its sandbox, held to its hosts, and forgets it when uninstalled", async () => {
    const response = await call("POST", "/api/v1/providers/install", INSTALL);
    expect(response.statusCode, response.body).toBe(200);
    const provider = context.services.registry.get("extra_post");
    expect(provider?.validateConfig({})).toEqual({ region: "de" });
    expect(provider?.http.limits["api.extra.example"]?.intervalMs).toBeGreaterThanOrEqual(1_000);
    const added = await call("POST", "/api/v1/connections", {
      provider: "extra_post",
      kind: "tracking",
      label: "Extra",
    });
    expect(added.statusCode, added.body).toBe(201);
    const parcel = await call("POST", "/api/v1/parcels", {
      carrier: "extra_post",
      tracking_number: "X1000",
    });
    expect(parcel.statusCode, parcel.body).toBe(201);
    await context.services.scheduler.runDue();
    const { id } = parcel.json<{ id: string }>();
    const read = (await call("GET", `/api/v1/parcels/${id}`)).json<{ raw_status: string }>();
    expect(read.raw_status).toBe("from the carrier de ERR_ACCESS_DENIED refused");

    await call("DELETE", "/api/v1/providers/provider/extra_post");
    expect(context.services.registry.get("extra_post")).toBeUndefined();
  });

  it("holds back an update that asks for more until the owner allows it, and goes back", async () => {
    await call("POST", "/api/v1/providers/install", INSTALL);
    await context.services.installs.setAutoUpdate("provider", "extra_post", true);
    tags(V1, V2);
    const network = [
      ...MANIFEST.permissions.network,
      { host: "more.example", reason: "More of it." },
    ];
    serve(V2, { ...MANIFEST, permissions: { ...MANIFEST.permissions, network } }, CODE);
    const [result] = await context.services.installs.updateAll();
    expect(result?.error).toContain("more.example");
    expect(await installed("extra_post")).toMatchObject({
      version: "v1.0.0",
      update: { adds: ["host more.example"] },
    });
    const allowed = await call("POST", "/api/v1/providers/install", { ...INSTALL, ref: V2 });
    expect(allowed.statusCode, allowed.body).toBe(200);
    expect(await installed("extra_post")).toMatchObject({
      version: "v1.0.1",
      previous_version: "v1.0.0",
      update: null,
    });
    const back = await call("POST", "/api/v1/providers/provider/extra_post/rollback");
    expect(back.statusCode, back.body).toBe(200);
    expect(await installed("extra_post")).toMatchObject({ version: "v1.0.0", auto_update: false });
  });

  it("refuses code that does not fit its manifest and keeps the running version", async () => {
    await call("POST", "/api/v1/providers/install", INSTALL);
    tags(V1, V2);
    serve(V2, MANIFEST, CODE.replace('id: "extra_post",', 'id: "other",'));
    const broken = await call("POST", "/api/v1/providers/install", { ...INSTALL, ref: V2 });
    expect(broken.json<{ params: { reason: string } }>().params.reason).toBe("invalid");
    expect(await installed("extra_post")).toMatchObject({ version: "v1.0.0" });
    expect(context.services.registry.get("extra_post")).toBeDefined();
  });

  it("installs a consumer from an uploaded file and starts it again with the server", async () => {
    const manifest = {
      schema: 1,
      id: "extra_hook",
      name: "Extra hook",
      description: "Posts titles.",
      fields: [],
      permissions: { network: [{ config: "url", reason: "Your server." }], smtp: false },
    };
    const file = archive({
      "open-parcels-consumer.json": JSON.stringify(manifest),
      "consumer.mjs": CONSUMER,
    });
    const uploaded = await call("POST", "/api/v1/providers/upload", { file });
    expect(uploaded.statusCode, uploaded.body).toBe(200);
    const listed = async () =>
      (await call("GET", "/api/v1/consumers/available")).json<{ id: string }[]>();
    expect((await listed()).map((consumer) => consumer.id)).toContain("extra_hook");
    context.services.installs.stop();
    context.services.consumerCatalog.delete("extra_hook");
    await context.services.installs.start();
    expect((await listed()).map((consumer) => consumer.id)).toContain("extra_hook");
    const bad = await call("POST", "/api/v1/providers/upload", { file: archive({ a: "b" }) });
    expect(bad.statusCode).toBe(400);
  });
});
