import { createHash } from "node:crypto";
import type { Kysely } from "kysely";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import {
  acceptanceRank,
  acceptingProviders,
  ANY_NUMBER_RANK,
  NO_ORDER,
  numberOwner,
  type Candidate,
  type LookupOrder,
} from "./accepts.js";
import { removeOrphanedAutoConnections } from "./connections.js";
import { detectCarrier } from "./detect.js";
import { NO_HOME, trackingConnectionIn, type HomeOf } from "./linking.js";
import type { ProviderRegistry } from "./registry.js";

/**
 * At most this many sources are linked to one number. A broad number (twelve digits, say) can match
 * dozens of carriers' formats, and every installed any-number service on top; asking them all would
 * spend everyone's rate limits on one parcel. The ranking puts the number's own carriers (a passed
 * check, then a specific format, then a failed check) before any-number services, so a cap keeps
 * the carriers and drops the long tail.
 */
export const MAX_SOURCES = 12;

/** Parcels whose sources one relink pass checks, newest change first; the rest wait for the next. */
const RELINK_BATCH = 50;

/**
 * The rank of the parcel's own carrier when its pattern does not take the number (the shared
 * rules detected it, or it accepts nothing yet): as a specific format.
 */
const OWN_CARRIER_RANK = 1;

/** One source a parcel is linked to. */
export interface PlannedSource {
  readonly providerId: string;
  readonly connectionId: string;
  /** `acceptanceRank`, or {@link OWN_CARRIER_RANK} for the parcel's own carrier. */
  readonly rank: number;
}

/** The owner's order of any-number services, read when needed (the `lookup_order` setting). */
export type LookupOrderOf = () => LookupOrder;
const NO_LOOKUP_ORDER: LookupOrderOf = () => NO_ORDER;

/** What linking reads from the owner's settings: Home's postcode and the lookup services' order. */
export interface SourceSettings {
  readonly home: HomeOf;
  readonly order: LookupOrderOf;
}
const NO_SOURCE_SETTINGS: SourceSettings = { home: NO_HOME, order: NO_LOOKUP_ORDER };

/** Home's postcode as the signature sees it; nothing without one, so older signatures still hold. */
function homeSignature(home: ReturnType<HomeOf>): string[] {
  return home === null ? [] : [`home\u0000${home.postcode}\u0000${home.country ?? ""}`];
}

/**
 * What a relink pass compares: the tracking providers installed, the numbers they accept, and the
 * tracking connections the user added (a lookup service, a carrier that needs settings), and Home's
 * postcode (a provider that `needs_postcode` gets its connection made once Home has one), and the
 * owner's order of any-number services (it ranks them). Any of
 * them changing makes every parcel's sources due again; connections the server makes on its own
 * do not count, as every parcel that needs one makes it while it is linked.
 */
export async function sourcesSignature(
  db: Kysely<Database>,
  registry: { list(): readonly Candidate[] },
  { home, order }: SourceSettings = NO_SOURCE_SETTINGS,
): Promise<string> {
  const providers = registry
    .list()
    .filter((provider) => provider.canTrack)
    .map((provider) => `${provider.manifest.id}\u0000${provider.manifest.tracking?.accepts ?? ""}`)
    .sort();
  const added = await db
    .selectFrom("connections")
    .select("id")
    .where("kind", "=", "tracking")
    .where("auto_created", "=", 0)
    // A disabled one is not linked; enabling it makes every parcel's sources due again.
    .where("state", "!=", "disabled")
    .orderBy("id")
    .execute();
  return createHash("sha256")
    .update(
      [
        ...providers,
        ...added.map((row) => row.id),
        ...homeSignature(home()),
        // Nothing while unset, so signatures from before the setting still hold.
        ...(order().length === 0 ? [] : [`order\u0000${order().join(",")}`]),
      ].join("\u0001"),
    )
    .digest("hex")
    .slice(0, 32);
}

/**
 * The sources for a number, best first, capped at {@link MAX_SOURCES}: the tracking connection of
 * every installed provider whose `accepts` takes it, created when the provider needs no settings
 * (as for a hand-added code); a lookup service or a carrier that needs settings only when the user
 * added its connection. `carrier`, the provider the parcel is filed under, is one of them even
 * when its pattern does not take the number (the shared rules detected it, or it accepts nothing
 * yet), unless `ownCarrier` is false: a parcel a shop handed over gets only the providers that take
 * its number. The cap never drops the parcel's own carrier or the one the shared rules detect, and
 * `linked`, the providers of the tracking sources the parcel has, count against it (and are
 * planned again while they take the number, to rank them; links it no longer takes do not count).
 */
export async function plannedSources(
  db: Kysely<Database>,
  registry: ProviderRegistry,
  clock: Clock,
  parcel: {
    readonly carrier: string;
    readonly trackingNumber: string;
    readonly ownCarrier?: boolean;
    readonly linked?: ReadonlySet<string>;
  },
  { home, order }: SourceSettings = NO_SOURCE_SETTINGS,
): Promise<PlannedSource[]> {
  const owner = numberOwner(registry, parcel.trackingNumber);
  const ranked = (await acceptingProviders(registry, parcel.trackingNumber, order()))
    // A number a shop owns (Amazon Logistics) is no other carrier's, whatever its format says.
    .filter((item) => owner === undefined || item.any || item.providerId === parcel.carrier)
    .map((item) => ({ providerId: item.providerId, rank: acceptanceRank(item, order()) }));
  const keep = new Set<string>();
  const detected = detectCarrier(registry, parcel.trackingNumber, null);
  if (detected !== undefined) keep.add(detected);
  if (parcel.ownCarrier !== false) {
    keep.add(parcel.carrier);
    if (!ranked.some((item) => item.providerId === parcel.carrier)) {
      ranked.push({ providerId: parcel.carrier, rank: OWN_CARRIER_RANK });
      ranked.sort((a, b) => a.rank - b.rank);
    }
  }
  const linked = parcel.linked ?? new Set<string>();
  const connectionFor = trackingConnectionIn(db, registry, clock, home);
  const planned: PlannedSource[] = [];
  const add = async ({ providerId, rank }: { providerId: string; rank: number }) => {
    const connectionId = await connectionFor(providerId);
    if (connectionId !== undefined) planned.push({ providerId, connectionId, rank });
  };
  const counted = (item: { providerId: string }) =>
    keep.has(item.providerId) || linked.has(item.providerId);
  for (const item of ranked.filter(counted)) await add(item);
  // Links whose provider no longer takes the number do not count: they are dropped or unranked.
  const taking = new Set(ranked.map((item) => item.providerId));
  const stillLinked = [...linked].filter((providerId) => taking.has(providerId));
  const used = () => new Set([...stillLinked, ...planned.map((source) => source.providerId)]).size;
  for (const item of ranked.filter((candidate) => !counted(candidate))) {
    if (used() >= MAX_SOURCES) break;
    await add(item);
  }
  return planned.sort((a, b) => a.rank - b.rank);
}

/**
 * The provider a new parcel is filed under before any source answered (there is no carrier
 * picker): the best-ranked provider that accepts the number and can be asked (its tracking
 * connection exists or needs no settings; it is made then). A number only any-number services take
 * goes to the carrier the shared rules detect, when there is one. Else the best provider that
 * accepts it although it cannot be asked yet (it needs settings): the parcel waits for its
 * connection, as before. Undefined: no installed provider takes the number.
 */
export async function carrierByNumber(
  db: Kysely<Database>,
  registry: ProviderRegistry,
  clock: Clock,
  trackingNumber: string,
  { home, order }: SourceSettings = NO_SOURCE_SETTINGS,
): Promise<string | undefined> {
  const owner = numberOwner(registry, trackingNumber);
  if (owner !== undefined) return owner;
  const connectionFor = trackingConnectionIn(db, registry, clock, home);
  const accepting = await acceptingProviders(registry, trackingNumber, order());
  for (const item of accepting) {
    if ((await connectionFor(item.providerId)) === undefined) continue;
    if (acceptanceRank(item) < ANY_NUMBER_RANK) return item.providerId;
    return detectCarrier(registry, trackingNumber, null) ?? item.providerId;
  }
  return (
    detectCarrier(registry, trackingNumber, null) ??
    accepting.find((item) => acceptanceRank(item) < ANY_NUMBER_RANK)?.providerId
  );
}

/**
 * Links a parcel to its planned sources in `db` (which may be a transaction). New links are made;
 * an existing one only takes its rank, so a source the owner unticked stays unticked. A tracking
 * source the plan no longer has (its pattern stopped taking the number, or a shop now owns it) is
 * dropped when it never found the parcel (see {@link dropLookAlikes}); one that did stays linked,
 * unranked: it counts last for the lead. Returns the connections that gained the parcel.
 */
export async function linkPlanned(
  db: Kysely<Database>,
  clock: Clock,
  parcelId: string,
  planned: readonly PlannedSource[],
): Promise<string[]> {
  await dropLookAlikes(db, clock, parcelId, planned);
  await db
    .updateTable("parcel_connections")
    .set({ rank: null })
    .where("parcel_id", "=", parcelId)
    .where("rank", "is not", null)
    .where((eb) =>
      eb(
        "connection_id",
        "in",
        eb.selectFrom("connections").select("id").where("kind", "=", "tracking"),
      ),
    )
    .$if(planned.length > 0, (qb) =>
      qb.where(
        "connection_id",
        "not in",
        planned.map((source) => source.connectionId),
      ),
    )
    .execute();
  if (planned.length === 0) return [];
  const now = isoNow(clock);
  const existing = new Set(
    (
      await db
        .selectFrom("parcel_connections")
        .select("connection_id")
        .where("parcel_id", "=", parcelId)
        .execute()
    ).map((row) => row.connection_id),
  );
  const added: string[] = [];
  for (const source of planned) {
    if (existing.has(source.connectionId)) {
      await db
        .updateTable("parcel_connections")
        .set({ rank: source.rank })
        .where("parcel_id", "=", parcelId)
        .where("connection_id", "=", source.connectionId)
        .where((eb) => eb.or([eb("rank", "is", null), eb("rank", "!=", source.rank)]))
        .execute();
      continue;
    }
    await db
      .insertInto("parcel_connections")
      .values({
        parcel_id: parcelId,
        connection_id: source.connectionId,
        external_ref: null,
        role: "primary",
        last_seen_at: now,
        rank: source.rank,
      })
      .onConflict((oc) => oc.doNothing())
      .execute();
    added.push(source.connectionId);
  }
  return added;
}

/**
 * Removes the parcel's tracking links that are not in `planned` and never found it: no `found`
 * answer and no scan from them. They were linked only because the number looked like theirs (links
 * made before a shop owned the number, or before a pattern was tightened) and would otherwise stay
 * on the parcel forever. Server-made connections left without parcels go too.
 */
async function dropLookAlikes(
  db: Kysely<Database>,
  clock: Clock,
  parcelId: string,
  planned: readonly PlannedSource[],
): Promise<void> {
  const stale = await db
    .selectFrom("parcel_connections")
    .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
    .select("parcel_connections.connection_id")
    .where("parcel_connections.parcel_id", "=", parcelId)
    .where("connections.kind", "=", "tracking")
    .where((eb) =>
      eb.or([
        eb("parcel_connections.answer", "is", null),
        eb("parcel_connections.answer", "!=", "found"),
      ]),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("parcel_events")
            .select("parcel_events.id")
            .where("parcel_events.parcel_id", "=", parcelId)
            .whereRef("parcel_events.connection_id", "=", "parcel_connections.connection_id"),
        ),
      ),
    )
    .$if(planned.length > 0, (qb) =>
      qb.where(
        "parcel_connections.connection_id",
        "not in",
        planned.map((source) => source.connectionId),
      ),
    )
    .execute();
  if (stale.length === 0) return;
  const ids = stale.map((row) => row.connection_id);
  await db
    .deleteFrom("parcel_connections")
    .where("parcel_id", "=", parcelId)
    .where("connection_id", "in", ids)
    .execute();
  await removeOrphanedAutoConnections(db, clock, ids);
}

/** Remembers that a parcel's sources were linked for this number and these providers. */
export async function markChecked(
  db: Kysely<Database>,
  parcelId: string,
  number: string,
  registry: string,
): Promise<void> {
  await db
    .insertInto("source_checks")
    .values({ parcel_id: parcelId, number, registry })
    .onConflict((oc) => oc.column("parcel_id").doUpdateSet({ number, registry }))
    .execute();
}

/** Makes connections that gained parcels due now, unless a carrier's own pause still binds them. */
export async function makeDue(
  db: Kysely<Database>,
  clock: Clock,
  connectionIds: ReadonlySet<string>,
): Promise<void> {
  if (connectionIds.size === 0) return;
  const now = isoNow(clock);
  await db
    .updateTable("connections")
    .set({ next_run_at: now })
    .where("id", "in", [...connectionIds])
    .where((eb) => eb.or([eb("backoff_until", "is", null), eb("backoff_until", "<=", now)]))
    .execute();
}

/**
 * Links active parcels to every source that accepts their number (decision record 0008): parcels
 * from emails, shops and imports, parcels stored before, parcels whose number changed, and all of
 * them again once the installed providers changed. At most {@link RELINK_BATCH} parcels per pass,
 * newest change first. A parcel its own account lists (a carrier account, a shop delivering itself)
 * is left to that account: its "number" may be the shop's own reference. Connections that gained
 * parcels are made due at once. Returns them.
 */
export async function relinkSources(
  db: Kysely<Database>,
  registry: ProviderRegistry,
  clock: Clock,
  { home, order }: SourceSettings = NO_SOURCE_SETTINGS,
): Promise<Set<string>> {
  const signature = await sourcesSignature(db, registry, { home, order });
  const due = await db
    .selectFrom("parcels")
    .leftJoin("source_checks", "source_checks.parcel_id", "parcels.id")
    .select(["parcels.id", "parcels.carrier", "parcels.tracking_number"])
    // As before decision record 0008: a parcel a shop hands over or an account lists is not also
    // its carrier's; one only its tracking sources follow is.
    .select((eb) =>
      eb
        .exists(
          eb
            .selectFrom("parcel_connections as followed")
            .innerJoin("connections as follower", "follower.id", "followed.connection_id")
            .select("followed.parcel_id")
            .whereRef("followed.parcel_id", "=", "parcels.id")
            .where("followed.role", "in", ["primary", "handoff"])
            .where("follower.kind", "!=", "tracking"),
        )
        .as("followed"),
    )
    .where("parcels.delivered", "=", 0)
    .where("parcels.archived_at", "is", null)
    .where("parcels.removed_at", "is", null)
    .where((eb) =>
      eb.or([
        eb("parcels.manual_status", "is", null),
        eb("parcels.manual_status", "!=", "delivered"),
      ]),
    )
    .where((eb) =>
      eb.or([
        eb("source_checks.parcel_id", "is", null),
        eb("source_checks.registry", "!=", signature),
        eb("source_checks.number", "!=", eb.ref("parcels.tracking_number")),
      ]),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("parcel_connections as own")
            .innerJoin("connections as owner", "owner.id", "own.connection_id")
            .select("own.parcel_id")
            .whereRef("own.parcel_id", "=", "parcels.id")
            .where("own.role", "=", "primary")
            .where("owner.kind", "in", ["account", "shop"])
            .whereRef("owner.provider", "=", "parcels.carrier"),
        ),
      ),
    )
    .orderBy("parcels.updated_at", "desc")
    .limit(RELINK_BATCH)
    .execute();
  const touched = new Set<string>();
  for (const parcel of due) {
    const linked = await db
      .selectFrom("parcel_connections")
      .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
      .select("connections.provider")
      .where("parcel_connections.parcel_id", "=", parcel.id)
      .where("connections.kind", "=", "tracking")
      .execute();
    const planned = await plannedSources(
      db,
      registry,
      clock,
      {
        carrier: parcel.carrier,
        trackingNumber: parcel.tracking_number,
        ownCarrier: Number(parcel.followed) === 0,
        linked: new Set(linked.map((row) => row.provider)),
      },
      { home, order },
    );
    await db.transaction().execute(async (trx) => {
      for (const id of await linkPlanned(trx, clock, parcel.id, planned)) touched.add(id);
      await markChecked(trx, parcel.id, parcel.tracking_number, signature);
    });
  }
  await makeDue(db, clock, touched);
  return touched;
}

/**
 * Ranks every tracking link stored without a rank, all at once (run at startup: links from before
 * decision record 0008 have none, and the relink passes after runs take only parcels that are due,
 * {@link RELINK_BATCH} at a time). A provider that takes the parcel's number gets its
 * `acceptanceRank`, the parcel's own carrier otherwise {@link OWN_CARRIER_RANK}; any other stays
 * unranked, which counts last. Returns how many links were ranked.
 */
export async function rankUnrankedLinks(
  db: Kysely<Database>,
  registry: ProviderRegistry,
  order: LookupOrderOf = NO_LOOKUP_ORDER,
): Promise<number> {
  const rows = await db
    .selectFrom("parcel_connections")
    .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
    .innerJoin("parcels", "parcels.id", "parcel_connections.parcel_id")
    .select([
      "parcel_connections.parcel_id",
      "parcel_connections.connection_id",
      "connections.provider",
      "parcels.carrier",
      "parcels.tracking_number",
    ])
    .where("connections.kind", "=", "tracking")
    .where("parcel_connections.rank", "is", null)
    .execute();
  const ranksByNumber = new Map<string, Map<string, number>>();
  const ranked: { parcelId: string; connectionId: string; rank: number }[] = [];
  for (const row of rows) {
    let ranks = ranksByNumber.get(row.tracking_number);
    if (ranks === undefined) {
      const accepting = await acceptingProviders(registry, row.tracking_number, order());
      ranks = new Map(accepting.map((item) => [item.providerId, acceptanceRank(item, order())]));
      ranksByNumber.set(row.tracking_number, ranks);
    }
    const rank =
      ranks.get(row.provider) ?? (row.provider === row.carrier ? OWN_CARRIER_RANK : undefined);
    if (rank !== undefined) {
      ranked.push({ parcelId: row.parcel_id, connectionId: row.connection_id, rank });
    }
  }
  if (ranked.length === 0) return 0;
  await db.transaction().execute(async (trx) => {
    for (const { parcelId, connectionId, rank } of ranked) {
      await trx
        .updateTable("parcel_connections")
        .set({ rank })
        .where("parcel_id", "=", parcelId)
        .where("connection_id", "=", connectionId)
        .execute();
    }
  });
  return ranked.length;
}
