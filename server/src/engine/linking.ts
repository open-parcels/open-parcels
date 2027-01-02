import type { Kysely } from "kysely";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import { appendEvent } from "../events/bus.js";
import type { HomePostcode } from "../provider/api.js";
import {
  InvalidConnectionConfigError,
  type ProviderRegistry,
  type RegisteredProvider,
} from "./registry.js";

/** The tracking connection of a carrier, created if missing; undefined when no provider can track it. */
export type TrackingConnectionFor = (carrier: string) => Promise<string | undefined>;

/** The owner's Home postcode (Settings → Home) as it is now, or null when Home has none. */
export type HomeOf = () => HomePostcode | null;

/** No Home postcode: for callers that have none to give (imports, tools). */
export const NO_HOME: HomeOf = () => null;

/**
 * Home's postcode for a provider that declares `home_postcode` and serves Home's country (a
 * national carrier looks a German postcode up in vain); null otherwise.
 */
export function homeFor(
  provider: RegisteredProvider,
  home: HomePostcode | null,
): HomePostcode | null {
  if (home === null || provider.manifest.permissions.home_postcode !== true) return null;
  const countries = provider.manifest.countries;
  return home.country === null || countries.includes("*") || countries.includes(home.country)
    ? home
    : null;
}

/**
 * True when the provider can run with an empty configuration, so a connection can be made for it:
 * it runs without sign-in data (FedEx's tracking needs the user's own API key; a carrier whose
 * sign-in is only for its account does not), its settings validate empty and, when its manifest
 * says it `needs_postcode`, Home has a postcode it gets.
 */
export function acceptsEmptyConfig(
  provider: RegisteredProvider,
  home: HomePostcode | null = null,
): boolean {
  if (provider.manifest.tracking?.needs_postcode === true && homeFor(provider, home) === null) {
    return false;
  }
  try {
    provider.validateConfig({});
    provider.validateSecret(null);
    return true;
  } catch (error) {
    if (error instanceof InvalidConnectionConfigError) {
      return false;
    }
    throw error;
  }
}

/**
 * The tracking connection of a provider in `db` (which may be a transaction), created on first use and
 * due at once. Undefined when no installed provider can track the carrier (or it is switched off), or when its provider needs
 * settings (a postcode, a country) that only the user can give; such parcels stay unfollowed until
 * the user adds the connection, and are linked to it then. A lookup service the user disabled is
 * not one. Looked up and made in one transaction, so callers at the same time share one connection.
 */
export function trackingConnectionIn(
  db: Kysely<Database>,
  registry: ProviderRegistry,
  clock: Clock,
  home: HomeOf = NO_HOME,
): TrackingConnectionFor {
  return async (carrier) => {
    const provider = registry.get(carrier);
    if (provider?.canTrack !== true || !registry.isOn(carrier)) {
      return undefined;
    }
    const find = (trx: Kysely<Database>) => connectionOf(trx, clock, provider, carrier, home());
    return db.isTransaction ? find(db) : db.transaction().execute(find);
  };
}

/** `trackingConnectionIn`'s work, in one transaction. */
async function connectionOf(
  db: Kysely<Database>,
  clock: Clock,
  provider: RegisteredProvider,
  carrier: string,
  home: HomePostcode | null,
): Promise<string | undefined> {
  const existing = await db
    .selectFrom("connections")
    .select("id")
    .where("provider", "=", carrier)
    .where("kind", "=", "tracking")
    .$if(provider.info.fallback, (qb) => qb.where("state", "!=", "disabled"))
    .orderBy("created_at")
    .executeTakeFirst();
  if (existing !== undefined) {
    return existing.id;
  }
  if (provider.info.fallback || !acceptsEmptyConfig(provider, home)) {
    // GLS, Evri and others need a postcode or a country, and a lookup service is the user's
    // own choice (a service address, an API key): the user has to add the connection.
    return undefined;
  }
  const id = crypto.randomUUID();
  const now = isoNow(clock);
  await db
    .insertInto("connections")
    .values({
      id,
      provider: carrier,
      kind: "tracking",
      label: `${provider.info.name} tracking`,
      config: "{}",
      secret_blob: null,
      session_blob: null,
      state: "ok",
      state_reason: null,
      carrier_message: null,
      next_run_at: now,
      // Made by the server, not the user: removed again once its last parcel is deleted.
      auto_created: 1,
      created_at: now,
      updated_at: now,
    })
    .execute();
  // Clients add the connection's device at once; the caller's next notify delivers it.
  await appendEvent(db, clock, {
    type: "connection.added",
    parcelId: null,
    payload: {
      connection: {
        id,
        provider: carrier,
        label: `${provider.info.name} tracking`,
        kind: "tracking",
      },
      state: "ok",
      state_reason: null,
      carrier_message: null,
    },
  });
  return id;
}

interface LinkResult {
  readonly connections: ReadonlySet<string>;
  readonly parcels: number;
  /** Carriers whose parcels stayed unfollowed: no provider tracks them, or it needs settings. */
  readonly unlinkedCarriers: ReadonlySet<string>;
}

/**
 * Links every active parcel (undelivered, not archived, not removed) that no carrier connection
 * follows to its carrier's tracking connection, the same link `POST /parcels` makes. Idempotent: a
 * parcel already followed is never touched. Returns the tracking connections that gained parcels and
 * how many parcels were linked. Used by the import of the old app; the other sources that accept a
 * parcel's number are linked by the next relink pass (`sources.ts`).
 */
export async function linkUntrackedParcels(
  db: Kysely<Database>,
  clock: Clock,
  connectionFor: TrackingConnectionFor,
): Promise<LinkResult> {
  const unfollowed = await db
    .selectFrom("parcels")
    .select(["parcels.id", "parcels.carrier"])
    .where("parcels.delivered", "=", 0)
    .where("parcels.archived_at", "is", null)
    .where("parcels.removed_at", "is", null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("parcel_connections as followed")
            .innerJoin("connections as follower", "follower.id", "followed.connection_id")
            .select("followed.parcel_id")
            .whereRef("followed.parcel_id", "=", "parcels.id")
            // An account or shop following it is no tracking: the parcel still gets its carrier's,
            // as the fallback when the account fails.
            .where("followed.role", "in", ["primary", "handoff"])
            .where("follower.kind", "=", "tracking"),
        ),
      ),
    )
    .execute();
  const touched = new Set<string>();
  const unlinked = new Set<string>();
  let parcels = 0;
  const byCarrier = new Map<string, string | undefined>();
  for (const parcel of unfollowed) {
    if (!byCarrier.has(parcel.carrier)) {
      byCarrier.set(parcel.carrier, await connectionFor(parcel.carrier));
    }
    const connectionId = byCarrier.get(parcel.carrier);
    if (connectionId === undefined) {
      unlinked.add(parcel.carrier);
      continue;
    }
    await db
      .insertInto("parcel_connections")
      .values({
        parcel_id: parcel.id,
        connection_id: connectionId,
        external_ref: null,
        role: "primary",
        last_seen_at: isoNow(clock),
      })
      .onConflict((oc) => oc.doNothing())
      .execute();
    touched.add(connectionId);
    parcels += 1;
  }
  return { connections: touched, parcels, unlinkedCarriers: unlinked };
}
