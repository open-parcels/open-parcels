import { createHash, createHmac, hkdfSync, randomUUID, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdirSync } from "node:fs";
import { readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import type { Logger } from "pino";
import { fetch as undiciFetch } from "undici";
import { hostAllowed, isPrivateAddress } from "../net/address.js";
import { pruneFiles } from "../fs/cache.js";
import { readCapped, type MinimalResponse } from "../net/body.js";
import { guardedAgent } from "../net/guarded-fetch.js";
import { userAgent } from "../version.js";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_CACHE_BYTES = 200 * 1024 * 1024;
/** A failed download is not tried again this soon: a dead logo is no upstream fetch per request. */
const FAILURE_MEMORY_MS = 10 * 60 * 1000;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);

const LOGO_TYPES: ReadonlySet<string> = new Set([
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

export class ImageProxyError extends Error {
  override readonly name = "ImageProxyError";

  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export type Resolver = (host: string) => Promise<string[]>;
const dnsResolver: Resolver = async (host) =>
  (await lookup(host, { all: true })).map((entry) => entry.address);

/** The parts of a fetch response the proxy uses; lets tests supply a fake. */
export type ImageFetch = (
  url: URL,
  init: { headers: Record<string, string> },
) => Promise<MinimalResponse>;

const guardedFetch: ImageFetch = (url, init) =>
  undiciFetch(url, {
    headers: init.headers,
    redirect: "manual",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    dispatcher: guardedAgent,
  });

export interface ImageProxyOptions {
  readonly secretKey: Buffer;
  readonly cacheDir: string;
  readonly logger: Logger;
  readonly maxCacheBytes?: number;
  readonly fetchImpl?: ImageFetch;
  readonly resolve?: Resolver;
  /**
   * Hosts images may come from: the union of the carriers' `imageHosts`. Every hop, redirects
   * included, must match. Unset allows any public host (tests only).
   */
  readonly allowedHosts?: () => Iterable<string>;
  /**
   * Also accept SVG and ICO (carrier logos; some carriers publish only a tab icon). Only for a proxy whose answers are served with a
   * `default-src 'none'` content security policy, which keeps an SVG's scripts from running.
   */
  readonly svg?: boolean;
}

/**
 * Serves remote item pictures and delivery photos from this server, so clients never load
 * third-party or carrier-signed links. Addresses are signed: the proxy only fetches what the
 * server itself handed out.
 */
/** Where an image is cached: the hash of its address. */
function cacheName(remote: URL): string {
  return createHash("sha256").update(remote.toString()).digest("hex");
}

export class ImageProxy {
  readonly #key: Buffer;
  readonly #cacheDir: string;
  readonly #maxCacheBytes: number;
  readonly #fetch: ImageFetch;
  readonly #resolve: Resolver;
  readonly #pending = new Map<string, Promise<{ body: Buffer; type: string }>>();
  /** Downloads that failed lately, by cache name, until when, and why. */
  readonly #failed = new Map<string, { until: number; error: ImageProxyError }>();

  constructor(private readonly options: ImageProxyOptions) {
    this.#key = Buffer.from(
      hkdfSync("sha256", options.secretKey, Buffer.alloc(0), "open-parcels image proxy", 32),
    );
    this.#cacheDir = options.cacheDir;
    this.#maxCacheBytes = options.maxCacheBytes ?? DEFAULT_CACHE_BYTES;
    this.#fetch = options.fetchImpl ?? guardedFetch;
    this.#resolve = options.resolve ?? dnsResolver;
    mkdirSync(this.#cacheDir, { recursive: true });
  }

  #sign(token: string): string {
    return createHmac("sha256", this.#key).update(token).digest("base64url").slice(0, 32);
  }

  /**
   * The public path of a parcel's or order's picture for link previews (chat apps fetch it without
   * a login). Signed, so only a page this server rendered can name one.
   */
  previewPath(kind: "parcels" | "orders", id: string): string {
    return `/img/preview/${kind}/${id}.${this.#sign(`preview:${kind}:${id}`)}.png`;
  }

  /** Whether `signature` is the one `previewPath` gives for this picture. */
  isPreview(kind: "parcels" | "orders", id: string, signature: string): boolean {
    const expected = Buffer.from(this.#sign(`preview:${kind}:${id}`));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  /** The proxied path for a remote image, or null when the URL is not an https URL. */
  pathFor(remote: string | null): string | null {
    if (remote === null) {
      return null;
    }
    let url: URL;
    try {
      url = new URL(remote);
    } catch {
      return null;
    }
    if (url.protocol !== "https:") {
      return null;
    }
    const token = Buffer.from(url.toString(), "utf8").toString("base64url");
    return `/img/${token}.${this.#sign(token)}`;
  }

  /** Verifies the signature and returns the image, from the cache or freshly fetched. */
  async get(token: string, signature: string): Promise<{ body: Buffer; type: string }> {
    const expected = Buffer.from(this.#sign(token));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      throw new ImageProxyError(404, "Unknown image.");
    }
    const remote = new URL(Buffer.from(token, "base64url").toString("utf8"));
    const name = cacheName(remote);
    const cached = await this.#readCache(name);
    if (cached !== undefined) {
      return cached;
    }
    return this.#shared(remote, name);
  }

  /**
   * One download per image at a time, shared by concurrent requests; a failure is remembered for a
   * while so a dead address is not fetched again on every request (AU-1-51).
   */
  #shared(remote: URL, name: string): Promise<{ body: Buffer; type: string }> {
    const failed = this.#failed.get(name);
    if (failed !== undefined && failed.until > Date.now()) return Promise.reject(failed.error);
    let pending = this.#pending.get(name);
    if (pending === undefined) {
      pending = this.#download(remote, name)
        .catch((error: unknown) => {
          // A plain network error is the image host's problem, never an HTTP 500 of ours.
          const failure =
            error instanceof ImageProxyError
              ? error
              : new ImageProxyError(502, "The image host could not be reached.");
          this.#failed.set(name, { until: Date.now() + FAILURE_MEMORY_MS, error: failure });
          throw failure;
        })
        .finally(() => this.#pending.delete(name));
      this.#pending.set(name, pending);
    }
    return pending;
  }

  /**
   * Downloads a remote image into the cache now, with the same checks as `get` (https, public
   * host on a carrier's allow-list, image type, size), unless it is there already: for pictures
   * whose address expires (delivery photos), so they are kept while the address still works.
   */
  async keep(remote: string): Promise<void> {
    const url = new URL(remote);
    const name = cacheName(url);
    if ((await this.#readCache(name)) === undefined) await this.#shared(url, name);
  }

  /** A kept image by its original address, or undefined when it is not (or no longer) cached. */
  async cached(remote: string): Promise<{ body: Buffer; type: string } | undefined> {
    return this.#readCache(cacheName(new URL(remote)));
  }

  async #readCache(name: string): Promise<{ body: Buffer; type: string } | undefined> {
    try {
      const [body, type] = await Promise.all([
        readFile(path.join(this.#cacheDir, `${name}.bin`)),
        readFile(path.join(this.#cacheDir, `${name}.type`), "utf8"),
      ]);
      return { body, type };
    } catch (error) {
      // A missing file is an ordinary cache miss; anything else is a real problem.
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  }

  async #assertPublic(url: URL): Promise<void> {
    if (url.protocol !== "https:") {
      throw new ImageProxyError(502, "Only https images are proxied.");
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const allowed = this.options.allowedHosts?.();
    if (allowed !== undefined && !hostAllowed(host, allowed)) {
      throw new ImageProxyError(502, "The image host is not on any carrier's allow-list.");
    }
    const addresses = isIP(host) === 0 ? await this.#resolve(host) : [host];
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
      throw new ImageProxyError(502, "The image host is not a public address.");
    }
  }

  async #download(start: URL, name: string): Promise<{ body: Buffer; type: string }> {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      await this.#assertPublic(url);
      // An honest User-Agent: some hosts (GLS's, behind Cloudflare) refuse Node's default one.
      const response = await this.#fetch(url, {
        headers: { accept: "image/*", "user-agent": userAgent() },
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location !== null) {
        url = new URL(location, url);
        continue;
      }
      if (!response.ok) {
        throw new ImageProxyError(502, `The image host answered ${response.status}.`);
      }
      const type =
        (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      if (!ALLOWED_TYPES.has(type) && !(this.options.svg === true && LOGO_TYPES.has(type))) {
        throw new ImageProxyError(502, "The remote file is not a supported image.");
      }
      const body = await readCapped(
        response,
        MAX_IMAGE_BYTES,
        () => new ImageProxyError(502, "The image is too large."),
      );
      await this.#store(name, body, type);
      return { body, type };
    }
    throw new ImageProxyError(502, "Too many redirects.");
  }

  /**
   * Writes both files through unique temporary names and renames: concurrent writers never share a
   * temporary file, and a reader never sees a half-written one. The type goes first, so a body is
   * never served with a stale type.
   */
  async #store(name: string, body: Buffer, type: string): Promise<void> {
    const write = async (file: string, data: Buffer | string): Promise<void> => {
      const temporary = `${file}.${randomUUID()}.tmp`;
      await writeFile(temporary, data);
      await rename(temporary, file);
    };
    await write(path.join(this.#cacheDir, `${name}.type`), type);
    await write(path.join(this.#cacheDir, `${name}.bin`), body);
  }

  /** Deletes the least recently written images until the cache fits its budget. */
  async prune(): Promise<number> {
    const entries = await readdir(this.#cacheDir);
    const files = await Promise.all(
      entries
        .filter((entry) => entry.endsWith(".bin"))
        .map(async (entry) => {
          const file = path.join(this.#cacheDir, entry);
          const info = await stat(file);
          return { path: file, size: info.size, mtimeMs: info.mtimeMs };
        }),
    );
    return pruneFiles(files, { maxBytes: this.#maxCacheBytes }, async (file) => {
      await unlink(file.path);
      await unlink(`${file.path.slice(0, -4)}.type`).catch((error: unknown) => {
        this.options.logger.debug({ err: error }, "Image type file was already gone.");
      });
    });
  }
}
