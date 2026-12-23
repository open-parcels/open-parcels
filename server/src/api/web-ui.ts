import { escapeHtml } from "../net/html.js";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { routeNotFound } from "./errors.js";
import { linkPreview, previewTags, type LinkPreviewSources } from "./link-preview.js";

/** Paths the web UI never answers, so an unknown API route stays a JSON 404. */
const SERVER_PREFIXES = ["/api/", "/ical/", "/img/", "/tiles/"] as const;
const BASE_PLACEHOLDER = "%OPENPARCELS_BASE%";
const TIME_ZONE_PLACEHOLDER = "%OPENPARCELS_TIMEZONE%";
const PREVIEW_PLACEHOLDER = "%OPENPARCELS_PREVIEW%";
/** Chat apps fetching a link preview, which do not all ask for HTML by name. */
const PREVIEW_BOTS =
  /Discordbot|TelegramBot|Slackbot|Twitterbot|facebookexternalhit|WhatsApp|Mastodon|Matrix|Synapse/i;
/** Home Assistant ingress prefixes look like `/api/hassio_ingress/<token>`. */
const INGRESS_PATH = /^\/api\/hassio_ingress\/[\w-]{1,128}$/;
/**
 * The Open Parcels Home Assistant integration's own proxy (its optional sidebar item) serves the UI
 * under `/api/open_parcels/ui/<config entry id>` and says so in this header. Any client could send
 * it, so it is honoured on every listener but only in this exact shape: letters and digits after a
 * fixed prefix. It changes nothing but the `<base href>` of the caller's own page (escaped as well),
 * so a forged one can neither add markup nor reach anyone else's browser.
 */
const PROXY_BASE_HEADER = "x-open-parcels-base";
const PROXY_PATH = /^\/api\/open_parcels\/ui\/[A-Za-z0-9]{1,64}$/;

/**
 * The page may load code, styles and fonts only from this server and talk only to it. Map tiles
 * and item pictures come through this server's own /tiles/ and /img/ proxies, so images need only
 * 'self' plus data: and blob: URLs. Scripts never run inline. Styles allow 'unsafe-inline' because
 * leaflet-ant-path ships its CSS through a style-loader runtime that injects <style> elements;
 * inline CSS cannot run code, so the script rule is what matters.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "font-src 'self' data:", // FullCalendar embeds its icon font as a data: URL
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // Home Assistant shows ingress pages in a frame on its own origin, which is this one.
  "frame-ancestors 'self'",
].join("; ");

/**
 * Headers for the HTML pages (the web UI and the API reference, `docs-page.ts`); the hashed assets
 * only carry caching headers.
 */
export const PAGE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-cache",
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "same-origin",
  // The web UI uses none of these (AU-2-22: no "use my location" exists, so no geolocation).
  "permissions-policy": "geolocation=(), camera=(), microphone=(), payment=()",
};

export interface WebUiOptions {
  /** Folder holding the built UI (`index.html` plus `assets/`). */
  readonly root: string;
  /** Only the ingress listener honours the `X-Ingress-Path` header. */
  readonly trustIngressPath: boolean;
  /** The zone the UI shows times in. */
  readonly timeZone: string;
  /** Where link previews read parcels and orders. */
  readonly preview: LinkPreviewSources;
  /** OPENPARCELS_PUBLIC_URL: makes preview pictures absolute; else the request's own address. */
  readonly publicUrl: URL | undefined;
}

export function isServerPath(url: string): boolean {
  const pathname = url.split("?", 1)[0] ?? url;
  return (
    pathname === "/api" ||
    pathname === "/ical" ||
    pathname === "/img" ||
    SERVER_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

/**
 * The base path the UI is served under: `/`, or the ingress or integration proxy prefix followed
 * by `/`.
 */
function basePath(request: FastifyRequest, trustIngressPath: boolean): string {
  const ingress = request.headers["x-ingress-path"];
  if (trustIngressPath && typeof ingress === "string" && INGRESS_PATH.test(ingress)) {
    return `${ingress}/`;
  }
  const proxy = request.headers[PROXY_BASE_HEADER];
  if (typeof proxy === "string" && PROXY_PATH.test(proxy)) {
    return `${proxy}/`;
  }
  return "/";
}

async function sendIndex(
  request: FastifyRequest,
  reply: FastifyReply,
  template: string,
  options: WebUiOptions,
): Promise<FastifyReply> {
  const base = basePath(request, options.trustIngressPath);
  const page = request.url.split("?", 1)[0] ?? "/";
  const preview = await linkPreview(page, options.preview);
  const root = options.publicUrl?.href ?? `${request.protocol}://${request.host}${base}`;
  return (
    reply
      .code(200)
      .type("text/html; charset=utf-8")
      .headers(PAGE_HEADERS)
      // The page differs by this header: no cache in between may hand one variant to everyone.
      .header("vary", PROXY_BASE_HEADER)
      .send(
        template
          .replaceAll(BASE_PLACEHOLDER, escapeHtml(base))
          .replace(PREVIEW_PLACEHOLDER, previewTags(preview, root)),
      )
  );
}

/**
 * Serves the built web UI: hashed assets as static files, and `index.html` (with the base path
 * filled in) for every other GET that is not an API, feed or image route.
 * Returns false when the folder has no build, so the server runs API-only.
 */
export async function registerWebUi(app: FastifyInstance, options: WebUiOptions): Promise<boolean> {
  const indexFile = path.join(options.root, "index.html");
  if (!existsSync(indexFile)) {
    return false;
  }
  const template = readFileSync(indexFile, "utf8").replaceAll(
    TIME_ZONE_PLACEHOLDER,
    escapeHtml(options.timeZone),
  );
  await app.register(fastifyStatic, {
    root: options.root,
    prefix: "/",
    index: false,
    wildcard: false,
    // index.html is only ever sent through the template, never raw.
    allowedPath: (pathName) => pathName !== "/index.html",
    setHeaders: (response, filePath) => {
      const immutable = filePath.includes(`${path.sep}assets${path.sep}`);
      void response.header(
        "cache-control",
        immutable ? "public, max-age=31536000, immutable" : "public, max-age=3600",
      );
    },
  });
  app.setNotFoundHandler((request, reply) => {
    const acceptsHtml =
      (request.headers.accept?.includes("text/html") ?? false) ||
      PREVIEW_BOTS.test(request.headers["user-agent"] ?? "");
    if (request.method === "GET" && !isServerPath(request.url) && acceptsHtml) {
      return sendIndex(request, reply, template, options);
    }
    return reply.code(404).send(routeNotFound(request.method, request.url));
  });
  return true;
}
