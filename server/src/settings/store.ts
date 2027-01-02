import type { Kysely } from "kysely";
import type { Logger } from "pino";
import { z } from "zod";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import { appendEvent, type EventBus } from "../events/bus.js";
import { PARCEL_LABEL_MODES, type ParcelLabelMode } from "../domain/parcel.js";
import { PROVIDERS_OFF } from "../engine/providers-off.js";
import { tailscaleSettingsSchema, type TailscaleSettings } from "../tailscale/state.js";

export const homeSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    label: z.string().trim().max(300).nullable().default(null),
    /**
     * The home address's postcode and country (ISO alpha-2), filled from the address search and
     * editable. Providers that declare `uses_home_postcode` get them to look parcels up.
     */
    postcode: z.string().trim().min(2).max(12).nullable().default(null),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable()
      .default(null),
  })
  .describe("Where parcels go: centres the maps and gives distances. Set by the user.");
export type Home = z.infer<typeof homeSchema>;

const HOME = "home";
const PARCEL_LABEL = "parcel_label";
const READER_NOTICE = "reader_password_notice_dismissed";
const FEED_HASH = "calendar_feed_token_hash";
const INSTALL_ID = "install_id";
const TAILSCALE = "tailscale";
const LOOKUP_ORDER = "lookup_order";

/** Provider ids of any-number lookup services, first counts most; at most 50. */
export const lookupOrderSchema = z
  .array(z.string().regex(/^[a-z0-9_]{1,64}$/))
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length, "Each service at most once.")
  .describe(
    "The order of lookup services (any-number providers): the first one's answer counts most " +
      "when several find a parcel. Services not named come after, by id.",
  );
const labelSchema = z.enum(PARCEL_LABEL_MODES);
const providersOffSchema = z.array(z.string().max(64));

/**
 * The server's settings, kept in memory and written through to the `settings` table. Parcel reads use the label mode on every row, so it must not cost a query.
 */
export class SettingsStore {
  #home: Home | null = null;
  #labelMode: ParcelLabelMode = "tracking_number";
  #readerNoticeDismissed = false;
  #feedHash: string | null = null;
  #installId: string | null = null;
  #tailscale: TailscaleSettings = {};
  #lookupOrder: readonly string[] = [];
  #providersOff: ReadonlySet<string> = new Set();

  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly bus: EventBus,
    private readonly logger: Logger,
  ) {}

  async load(): Promise<void> {
    const rows = await this.db.selectFrom("settings").select(["key", "value"]).execute();
    const values = new Map(rows.map((row) => [row.key, row.value]));
    const read = <T>(key: string, schema: z.ZodType<T>): T | undefined => {
      const raw = values.get(key);
      if (raw === undefined) return undefined;
      const parsed = schema.safeParse(parseStored(raw));
      if (parsed.success) return parsed.data;
      // Said, so a choice that reverts to its default (Tailscale exposure) does not go unnoticed.
      this.logger.warn(
        { key },
        "Ignoring a saved setting that is no longer valid; the default applies.",
      );
      return undefined;
    };
    this.#home = read(HOME, homeSchema) ?? null;
    this.#labelMode = read(PARCEL_LABEL, labelSchema) ?? "tracking_number";
    this.#readerNoticeDismissed = read(READER_NOTICE, z.literal(true)) ?? false;
    this.#feedHash = read(FEED_HASH, z.string()) ?? null;
    this.#installId = read(INSTALL_ID, z.string()) ?? null;
    this.#tailscale = read(TAILSCALE, tailscaleSettingsSchema) ?? {};
    this.#lookupOrder = read(LOOKUP_ORDER, lookupOrderSchema) ?? [];
    this.#providersOff = new Set(read(PROVIDERS_OFF, providersOffSchema) ?? []);
  }

  /** The Tailscale panel's choices; each missing field uses the container's TS_* default. */
  get tailscale(): TailscaleSettings {
    return this.#tailscale;
  }

  async setTailscale(value: TailscaleSettings): Promise<void> {
    await this.#write(TAILSCALE, Object.keys(value).length === 0 ? null : value);
    this.#tailscale = value;
  }

  /** A random id per installation, stored once; it spreads polling of different installs apart. */
  async installId(): Promise<string> {
    if (this.#installId === null) {
      const id = crypto.randomUUID();
      await this.#write(INSTALL_ID, id);
      this.#installId = id;
    }
    return this.#installId;
  }

  /** The SHA-256 of the secret in the ICS feed address; null while the feed is off. */
  get feedHash(): string | null {
    return this.#feedHash;
  }

  async setFeedHash(hash: string | null): Promise<void> {
    await this.#write(FEED_HASH, hash);
    this.#feedHash = hash;
  }

  /** Fires `settings.updated`: every parcel's display name may change, clients re-read. */
  async announce(changed: string): Promise<void> {
    await appendEvent(this.db, this.clock, {
      type: "settings.updated",
      parcelId: null,
      payload: { changed },
    });
    await this.bus.notify();
  }

  get home(): Home | null {
    return this.#home;
  }

  get labelMode(): ParcelLabelMode {
    return this.#labelMode;
  }

  /** The admin dismissed the "no reader password" notice; kept here so every browser knows. */
  get readerNoticeDismissed(): boolean {
    return this.#readerNoticeDismissed;
  }

  async dismissReaderNotice(): Promise<void> {
    await this.#write(READER_NOTICE, true);
    this.#readerNoticeDismissed = true;
  }

  async setHome(home: Home | null): Promise<void> {
    await this.#write(HOME, home);
    this.#home = home;
    await this.announce("home");
  }

  /** The owner's order of lookup services; empty: by id. */
  get lookupOrder(): readonly string[] {
    return this.#lookupOrder;
  }

  async setLookupOrder(order: readonly string[]): Promise<void> {
    await this.#write(LOOKUP_ORDER, order.length === 0 ? null : order);
    this.#lookupOrder = order;
    await this.announce("lookup_order");
  }

  /** Ids of the providers the admin switched off (#33); kept while one is not installed. */
  get providersOff(): ReadonlySet<string> {
    return this.#providersOff;
  }

  async switchProviders(ids: readonly string[], on: boolean): Promise<void> {
    const off = new Set(this.#providersOff);
    for (const id of ids) {
      if (on) off.delete(id);
      else off.add(id);
    }
    await this.#write(PROVIDERS_OFF, off.size === 0 ? null : [...off].sort());
    this.#providersOff = off;
    await this.announce("providers_off");
  }

  async setLabelMode(mode: ParcelLabelMode): Promise<void> {
    await this.#write(PARCEL_LABEL, mode === "tracking_number" ? null : mode);
    this.#labelMode = mode;
    await this.announce("parcel_label");
  }

  async #write(key: string, value: unknown): Promise<void> {
    if (value === null) {
      await this.db.deleteFrom("settings").where("key", "=", key).execute();
      return;
    }
    const now = isoNow(this.clock);
    const json = JSON.stringify(value);
    await this.db
      .insertInto("settings")
      .values({ key, value: json, updated_at: now })
      .onConflict((oc) => oc.column("key").doUpdateSet({ value: json, updated_at: now }))
      .execute();
  }
}

/** A stored JSON value; unreadable text reads as nothing, never stops the start (AU-1-88). */
export function parseStored(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}
