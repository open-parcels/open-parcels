import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PAGE_HEADERS } from "./web-ui.js";

/**
 * The interactive API reference: a public page that draws `openapi.json` with Scalar's standalone
 * browser build, served from this server (no CDN) under the web UI's content security policy.
 * Every URL on it is relative, so it works under a Home Assistant ingress or sidebar prefix too:
 * the page is `<base>api/v1/docs`, its files `docs/…`, the document `openapi.json` next to it.
 * "Try it" sends whatever token the reader pastes as a bearer token straight from the browser;
 * the server never stores it, and Scalar keeps it only in the page (`persistAuth: false`).
 */
const PAGE_PATH = "/api/v1/docs";

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>open-parcels API</title>
  </head>
  <body>
    <div id="open-parcels-api"></div>
    <script src="docs/scalar.js"></script>
    <script src="docs/init.js"></script>
  </body>
</html>
`;

/**
 * Starts Scalar. API paths start with `/api/v1`, so the server they go to is the page's base: two
 * levels up from `<base>api/v1/docs`. Light or dark follows the web UI's stored mode (the same
 * origin's local storage), else the device. Nothing reaches Scalar's services: no telemetry, no AI
 * agent, no request proxy, no "Open API Client" button (it hands the page's address to
 * client.scalar.com); its web fonts, which 1.82.1 declares even with `withDefaultFonts:
 * false`, are blocked by the CSP (`font-src 'self'`), so system fonts show. The mount element must
 * not have the id `api-reference`: Scalar's legacy HTML API mounts a second, empty reference above
 * any element with that id when its script loads.
 */
const INIT = `"use strict";
(function () {
  var page = new URL(window.location.href);
  var mode = null;
  try {
    mode = window.localStorage.getItem("open-parcels.mode");
  } catch (error) {
    mode = null;
  }
  var dark =
    mode === "dark" ||
    (mode !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  window.Scalar.createApiReference("#open-parcels-api", {
    url: new URL("openapi.json", page).href,
    servers: [{ url: new URL("../../", page).href.replace(/\\/$/, "") }],
    darkMode: dark,
    withDefaultFonts: false,
    telemetry: false,
    agent: { disabled: true },
    showDeveloperTools: "never",
    persistAuth: false,
    hideClientButton: true,
    authentication: { preferredSecurityScheme: "bearer" },
  });
})();
`;

/** Scalar's file and its gzip, read and compressed on first use. */
interface Bundle {
  readonly plain: Buffer;
  readonly gzip: Buffer;
}

/**
 * Scalar's build may be cached for an hour; the small start script is checked every time, so a
 * browser never pairs a new page with a start script from before an update (a blank page).
 */
function sendScript(
  reply: FastifyReply,
  body: string | Buffer,
  gzip: boolean,
  cache: "hour" | "revalidate",
): FastifyReply {
  return reply
    .type("text/javascript; charset=utf-8")
    .header("cache-control", cache === "hour" ? "public, max-age=3600" : "no-cache")
    .header("vary", "accept-encoding")
    .headers(gzip ? { "content-encoding": "gzip" } : {})
    .send(body);
}

const acceptsGzip = (request: FastifyRequest): boolean =>
  /\bgzip\b/u.test(request.headers["accept-encoding"] ?? "");

/** Registers the page and its two scripts; `scalarFile` is Scalar's standalone build. */
export function registerDocsPage(app: FastifyInstance, scalarFile: string): void {
  let bundle: Bundle | null = null;
  const load = (): Bundle => {
    if (bundle === null) {
      const plain = readFileSync(scalarFile);
      bundle = { plain, gzip: gzipSync(plain, { level: 9 }) };
    }
    return bundle;
  };
  // Public like the login page: the page and the document hold no data.
  const schema = { hide: true, security: [] };
  app.get(PAGE_PATH, { schema }, (_request, reply) =>
    reply.type("text/html; charset=utf-8").headers(PAGE_HEADERS).send(PAGE),
  );
  // Its relative URLs need the address without a trailing slash.
  app.get(`${PAGE_PATH}/`, { schema }, (_request, reply) => reply.redirect("../docs"));
  app.get(`${PAGE_PATH}/init.js`, { schema }, (_request, reply) =>
    sendScript(reply, INIT, false, "revalidate"),
  );
  app.get(`${PAGE_PATH}/scalar.js`, { schema }, (request, reply) => {
    const gzip = acceptsGzip(request);
    const { plain, gzip: packed } = load();
    return sendScript(reply, gzip ? packed : plain, gzip, "hour");
  });
}
