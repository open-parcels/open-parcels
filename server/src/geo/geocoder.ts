import { z } from "zod";
import { realSleep } from "../clock.js";
import type { FetchLike } from "../net/guarded-fetch.js";
import { readCapped } from "../net/body.js";

/** One place a search found. */
export interface Place {
  readonly label: string;
  readonly latitude: number;
  readonly longitude: number;
  /** Nominatim's `place_rank` (4 country … 30 building), null when the service did not say. */
  readonly rank: number | null;
  /** Nominatim's `addresstype` (`city`, `country`, `postcode`, …), null when not said. */
  readonly kind: string | null;
  /** Nominatim's `importance` (0–1, higher is better known), null when not said. */
  readonly importance: number | null;
  /** The place's postcode, when the service names one. */
  readonly postcode: string | null;
  /** ISO 3166-1 alpha-2, upper case (`DE`), when the service names it. */
  readonly country: string | null;
}

/** Settlement types that name a town even when Nominatim ranks the boundary as a state. */
const SETTLEMENTS = new Set(["city", "town", "village", "municipality", "hamlet", "suburb"]);
/** `place_rank` from which a match is a city or finer (13–16 city, 17+ town, suburb, postcode…). */
const MIN_STOP_RANK = 13;

/**
 * Whether a match is precise enough to stand for a scan's place on a route: a city, town,
 * district, postcode or finer. Countries, states, regions and counties (rank below 13) are
 * not, unless their type is a settlement: city-states such as Hamburg or Berlin are ranked as
 * states but are a city.
 */
export function isStopPrecise(place: Place): boolean {
  if (place.kind !== null && SETTLEMENTS.has(place.kind)) return true;
  return place.rank !== null && place.rank >= MIN_STOP_RANK;
}

export class GeocodeError extends Error {
  override readonly name = "GeocodeError";
}

export interface GeocoderOptions {
  /** Read per request, so a contact address saved in the UI applies at once. */
  readonly userAgent: () => string;
  /** Nominatim-compatible search endpoint, read per request; unset is the public Nominatim. */
  readonly endpoint?: () => string;
  readonly fetchImpl?: FetchLike;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** OpenStreetMap's public Nominatim; its policy allows light, user-triggered use only. */
export const NOMINATIM_SEARCH = "https://nominatim.openstreetmap.org/search";
/** Nominatim's usage policy: at most one request per second, from an identified client. */
const MIN_INTERVAL_MS = 1_000;
const TIMEOUT_MS = 10_000;
const CACHE_SIZE = 200;
/** Requests that may wait for their turn; more are refused rather than queued without end. */
const MAX_WAITING = 20;
/** The largest answer read. */
const MAX_BODY_BYTES = 1024 * 1024;
/** Enough to reach the right one of several places sharing a name (see route-choice.ts). */
const RESULTS = 8;

const answerSchema = z.array(
  z.object({
    display_name: z.string(),
    lat: z.coerce.number().min(-90).max(90),
    lon: z.coerce.number().min(-180).max(180),
    place_rank: z.number().int().optional(),
    addresstype: z.string().optional(),
    importance: z.number().optional(),
    address: z
      .object({ postcode: z.string().optional(), country_code: z.string().optional() })
      .optional(),
  }),
);

const named = z.string().optional();
/** A reverse lookup; `address` is missing where nothing is near (the middle of the sea). */
const addressSchema = z.object({
  address: z
    .object({
      road: named,
      house_number: named,
      city: named,
      town: named,
      village: named,
      municipality: named,
      country_code: named,
    })
    .optional(),
});

/**
 * Turns an address or place name into coordinates through a Nominatim-compatible service (the
 * public OpenStreetMap one unless configured), for the settings page's home search and the
 * opt-in background place lookup. Requests are queued one per second for the whole server and
 * answers cached, as Nominatim's usage policy asks; only the text searched for leaves the server.
 * Answers are kept per endpoint, so switching services never serves the old one's results.
 */
function blankToNull(value: string | undefined): string | null {
  const text = value?.trim() ?? "";
  return text === "" ? null : text;
}

class TooMuchError extends Error {}

export class Geocoder {
  readonly #cache = new Map<string, readonly Place[]>();
  /** Searches under way, so the same search asked twice at once is sent once. */
  readonly #pending = new Map<string, Promise<readonly Place[]>>();
  #queue: Promise<unknown> = Promise.resolve();
  #waiting = 0;
  #last = 0;

  constructor(private readonly options: GeocoderOptions) {}

  async search(query: string, language?: string): Promise<readonly Place[]> {
    const text = query.trim().replace(/\s+/gu, " ");
    if (text.length === 0) {
      return [];
    }
    const endpoint = this.options.endpoint?.() ?? NOMINATIM_SEARCH;
    const key = `${endpoint}\u0000${language ?? ""}\u0000${text.toLowerCase()}`;
    const cached = this.#cache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    let pending = this.#pending.get(key);
    if (pending === undefined) {
      pending = this.#queued(() => this.#search(endpoint, text, language)).finally(() => {
        this.#pending.delete(key);
      });
      this.#pending.set(key, pending);
    }
    const places = await pending;
    this.#cache.set(key, places);
    if (this.#cache.size > CACHE_SIZE) {
      const oldest = this.#cache.keys().next().value;
      if (oldest !== undefined) this.#cache.delete(oldest);
    }
    return places;
  }

  /** The address at a point, short: "Teststraße 1, Testtown, DE". Null when there is none. */
  async addressAt(point: {
    readonly latitude: number;
    readonly longitude: number;
  }): Promise<string | null> {
    // Nominatim's reverse lookup is beside its search.
    const endpoint = new URL(this.options.endpoint?.() ?? NOMINATIM_SEARCH);
    const url = new URL("reverse", endpoint);
    // A keyed service takes its key in the query: keep the endpoint's own parameters.
    for (const [name, value] of endpoint.searchParams) url.searchParams.set(name, value);
    url.searchParams.set("lat", String(point.latitude));
    url.searchParams.set("lon", String(point.longitude));
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    const parsed = addressSchema.safeParse(await this.#queued(() => this.#fetch(url, undefined)));
    if (!parsed.success) {
      throw new GeocodeError("The place search answered something unexpected.");
    }
    const { address } = parsed.data;
    if (address === undefined) return null;
    const parts = [
      [address.road, address.house_number].filter((part) => part !== undefined).join(" "),
      address.city ?? address.town ?? address.village ?? address.municipality ?? "",
      address.country_code?.toUpperCase() ?? "",
    ].filter((part) => part !== "");
    return parts.length === 0 ? null : parts.join(", ");
  }

  #queued<T>(request: () => Promise<T>): Promise<T> {
    if (this.#waiting >= MAX_WAITING) {
      return Promise.reject(new GeocodeError("The place search is busy; try again shortly."));
    }
    this.#waiting += 1;
    const run = this.#queue.then(request).finally(() => {
      this.#waiting -= 1;
    });
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /** The JSON answer (null when it is none), at most one request a second. */
  async #fetch(url: URL, language: string | undefined): Promise<unknown> {
    const now = this.options.now ?? Date.now;
    const sleep = this.options.sleep ?? realSleep;
    const wait = this.#last + MIN_INTERVAL_MS - now();
    if (wait > 0) await sleep(wait);
    this.#last = now();

    const fetchImpl = this.options.fetchImpl ?? fetch;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: {
          "user-agent": this.options.userAgent(),
          accept: "application/json",
          ...(language === undefined ? {} : { "accept-language": language }),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "error",
      });
    } catch {
      throw new GeocodeError("The place search could not be reached.");
    }
    if (!response.ok) {
      throw new GeocodeError(`The place search answered HTTP ${String(response.status)}.`);
    }
    let text: string;
    try {
      const body = await readCapped(response, MAX_BODY_BYTES, () => new TooMuchError());
      text = body.toString("utf8");
    } catch (error) {
      throw new GeocodeError(
        error instanceof TooMuchError
          ? "The place search answered too much."
          : "The place search's answer could not be read.",
      );
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  }

  async #search(
    endpoint: string,
    text: string,
    language: string | undefined,
  ): Promise<readonly Place[]> {
    const url = new URL(endpoint);
    url.searchParams.set("q", text);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", String(RESULTS));
    // For the postcode and country of a home address (providers that look parcels up by them).
    url.searchParams.set("addressdetails", "1");
    const parsed = answerSchema.safeParse(await this.#fetch(url, language));
    if (!parsed.success) {
      throw new GeocodeError("The place search answered something unexpected.");
    }
    return parsed.data.map((entry) => ({
      label: entry.display_name,
      latitude: entry.lat,
      longitude: entry.lon,
      rank: entry.place_rank ?? null,
      kind: entry.addresstype ?? null,
      importance: entry.importance ?? null,
      postcode: blankToNull(entry.address?.postcode),
      country: entry.address?.country_code?.toUpperCase() ?? null,
    }));
  }
}
