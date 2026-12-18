import type { ExpressionBuilder, Transaction } from "kysely";
import type { Logger } from "pino";
import type { Clock } from "../clock.js";
import type { Database, ConnectionRow, ParcelRow } from "../db/schema.js";
import type { Presentation } from "../parcels/repository.js";
import { snapshot, type ParcelSnapshot } from "../provider/snapshot.js";
import { foldParcel } from "./fold.js";
import { findParcelByNumber } from "./identity.js";

/**
 * Twins: one tracking number stored under a shop's name and under the carrier that delivers it.
 * The reconciler infers hand-offs from them and folds each pair into one parcel under the carrier.
 */

type Trx = Transaction<Database>;

/** What folding needs from the reconciler. */
export interface TwinEnv {
  readonly clock: Clock;
  readonly presentation: Presentation;
  readonly logger: Logger;
}

/**
 * Long enough to be a carrier's tracking code rather than a shop's own shipment key, so a shared
 * value across carriers means the same parcel.
 */
function isCarrierCode(trackingNumber: string): boolean {
  return /^[A-Z0-9]{8,40}$/i.test(trackingNumber);
}

/**
 * Parcels stored under a shop's name (a provider that has a shop connection) with this code, other than
 * `carrier`'s. Imported parcels count too, linked to the shop or not.
 */
async function shopTwins(
  trx: Trx,
  trackingNumber: string,
  carrier: string,
): Promise<{ carrier: string; tracking_number: string }[]> {
  return trx
    .selectFrom("parcels")
    .select(["parcels.carrier", "parcels.tracking_number"])
    .where("parcels.tracking_number", "=", trackingNumber)
    .where("parcels.carrier", "!=", carrier)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("connections")
          .select("connections.id")
          .where("connections.kind", "=", "shop")
          .whereRef("connections.provider", "=", "parcels.carrier"),
      ),
    )
    .execute();
}

/**
 * A hand-off goes to a carrier, never to another shop: a parcel stored under a provider that has a
 * shop connection is not a hand-off target, so a second shop's parcel with the same code is not
 * folded into it.
 */
function notUnderAShop(eb: ExpressionBuilder<Database, "parcels">) {
  return eb.not(
    eb.exists(
      eb
        .selectFrom("connections")
        .select("connections.id")
        .where("connections.kind", "=", "shop")
        .whereRef("connections.provider", "=", "parcels.carrier"),
    ),
  );
}

/**
 * The parcel a shop or account connection already lists under the same reference, for a snapshot
 * whose tracking number changed: a shop that first names a shipment by its own id and later by the
 * carrier's number reports one parcel, not two. Only that connection's own primary listing counts,
 * and only a parcel of the same carrier that was not removed.
 */
export async function findListedParcel(
  trx: Trx,
  connection: Pick<ConnectionRow, "id" | "kind">,
  carrier: string,
  externalRef: string | null,
): Promise<ParcelRow | undefined> {
  if (externalRef === null || (connection.kind !== "shop" && connection.kind !== "account")) {
    return undefined;
  }
  return trx
    .selectFrom("parcels")
    .innerJoin("parcel_connections", "parcel_connections.parcel_id", "parcels.id")
    .selectAll("parcels")
    .where("parcel_connections.connection_id", "=", connection.id)
    .where("parcel_connections.external_ref", "=", externalRef)
    .where("parcel_connections.role", "=", "primary")
    .where("parcels.carrier", "=", carrier)
    .where("parcels.removed_at", "is", null)
    .orderBy("parcels.first_seen_at")
    .executeTakeFirst();
}

/**
 * A shop that reports a carrier's code without naming the carrier (an unmapped carrier code, a
 * page without tracking details) still hands the parcel off: when exactly one parcel of another
 * carrier has the same code, the shop's snapshot becomes a hand-off to it.
 */
export async function withInferredHandoff(
  trx: Trx,
  connection: ConnectionRow,
  snapshot: ParcelSnapshot,
): Promise<ParcelSnapshot> {
  if (
    snapshot.handoff !== null ||
    connection.kind !== "shop" ||
    // A shop that names the carrier itself says who delivers; only one that files the parcel under
    // its own name (no tracking details) is handed off to the parcel of another carrier.
    snapshot.carrier !== connection.provider ||
    !isCarrierCode(snapshot.trackingNumber)
  ) {
    return snapshot;
  }
  const twins = await trx
    .selectFrom("parcels")
    .select(["carrier", "tracking_number"])
    .where("tracking_number", "=", snapshot.trackingNumber)
    .where("carrier", "!=", snapshot.carrier)
    .where(notUnderAShop)
    .execute();
  const [twin] = twins;
  return twins.length === 1 && twin !== undefined
    ? { ...snapshot, handoff: { carrier: twin.carrier, trackingNumber: twin.tracking_number } }
    : snapshot;
}

/**
 * The reverse: a carrier reports a code that a shop already stored under its own name. The shop's
 * parcel is folded into the carrier's, so the code is one parcel with two connections.
 */
export async function adoptShopTwin(
  trx: Trx,
  env: TwinEnv,
  snapshot: ParcelSnapshot,
): Promise<void> {
  if (!isCarrierCode(snapshot.trackingNumber)) {
    return;
  }
  const twins = await shopTwins(trx, snapshot.trackingNumber, snapshot.carrier);
  const [twin] = twins;
  if (twins.length !== 1 || twin === undefined) {
    return;
  }
  const target = await findParcelByNumber(trx, snapshot.carrier, snapshot.trackingNumber);
  await foldShopDuplicate(
    trx,
    env,
    {
      ...snapshot,
      carrier: twin.carrier,
      trackingNumber: twin.tracking_number,
      handoff: { carrier: snapshot.carrier, trackingNumber: snapshot.trackingNumber },
    },
    target,
  );
}

/**
 * Repairs codes stored twice, once by a shop and once by the carrier that delivers it, from
 * before hand-offs were inferred. Each pair becomes one parcel under the carrier. Idempotent.
 */
export async function foldStoredTwins(trx: Trx, env: TwinEnv): Promise<number> {
  const shopProviders = await trx
    .selectFrom("connections")
    .select("provider")
    .where("kind", "=", "shop")
    .distinct()
    .execute();
  if (shopProviders.length === 0) {
    return 0;
  }
  const rows = await trx
    .selectFrom("parcels")
    .select(["carrier", "tracking_number"])
    .where(
      "carrier",
      "in",
      shopProviders.map((row) => row.provider),
    )
    .execute();
  let folded = 0;
  for (const shop of rows) {
    if (!isCarrierCode(shop.tracking_number)) {
      continue;
    }
    const others = await trx
      .selectFrom("parcels")
      .selectAll()
      .where("tracking_number", "=", shop.tracking_number)
      .where("carrier", "!=", shop.carrier)
      .where(notUnderAShop)
      .execute();
    const [target] = others;
    if (others.length !== 1 || target === undefined) {
      continue;
    }
    await foldShopDuplicate(
      trx,
      env,
      snapshot({
        carrier: shop.carrier,
        trackingNumber: shop.tracking_number,
        status: null,
        rawStatus: null,
        handoff: { carrier: target.carrier, trackingNumber: target.tracking_number },
      }),
      target,
    );
    folded += 1;
  }
  return folded;
}

/**
 * A shop may have reported a parcel under its own key before it knew the real carrier. Once the
 * hand-off is known, that entry is moved under the carrier's key, or folded into the carrier's
 * parcel if one exists, so there is never a duplicate.
 */
export async function foldShopDuplicate(
  trx: Trx,
  env: TwinEnv,
  snapshot: ParcelSnapshot,
  target: ParcelRow | undefined,
): Promise<ParcelRow | undefined> {
  const handoff = snapshot.handoff;
  if (handoff === null) {
    return target;
  }
  const duplicate = await findParcelByNumber(trx, snapshot.carrier, snapshot.trackingNumber);
  if (duplicate === undefined || duplicate.id === target?.id) {
    return target;
  }
  if (target === undefined) {
    await trx
      .updateTable("parcels")
      .set({ carrier: handoff.carrier, tracking_number: handoff.trackingNumber })
      .where("id", "=", duplicate.id)
      .execute();
    // The shop's links now hand the parcel off; the carrier's own connection becomes primary.
    await trx
      .updateTable("parcel_connections")
      .set({ role: "handoff" })
      .where("parcel_id", "=", duplicate.id)
      .where("role", "=", "primary")
      .execute();
    env.logger.debug({ parcelId: duplicate.id }, "Re-keyed a shop parcel under its carrier.");
    return { ...duplicate, carrier: handoff.carrier, tracking_number: handoff.trackingNumber };
  }
  // History, links, raw payloads and items move over; the duplicate goes, naming the target.
  await foldParcel(trx, env, duplicate, target, { linkRole: "handoff" });
  env.logger.debug({ parcelId: target.id }, "Folded a shop duplicate into the carrier parcel.");
  return target;
}

/** The item titles of these parcels, by parcel. */
async function titlesOf(trx: Trx, ids: readonly string[]): Promise<Map<string, Set<string>>> {
  const titles = new Map<string, Set<string>>();
  if (ids.length === 0) return titles;
  const rows = await trx
    .selectFrom("items")
    .select(["parcel_id", "title"])
    .where("parcel_id", "in", ids)
    .execute();
  for (const row of rows) {
    const set = titles.get(row.parcel_id) ?? new Set<string>();
    set.add(row.title);
    titles.set(row.parcel_id, set);
  }
  return titles;
}

/**
 * A shop lists an order's lines that have not shipped yet as parcels of their own, and the shipment
 * a line goes out in as another (Amazon: `<order>-<item>` until it ships, then the shipment). Once
 * a complete listing no longer has such a parcel and exactly one parcel of the same order it does
 * list carries all of its items, the line has shipped: it is folded into that shipment at once
 * (history, timeline and links move over), instead of standing beside it as a duplicate until the
 * removal grace period ends. Parcels another connection also follows are left alone.
 */
export async function foldShippedLines(
  trx: Trx,
  env: TwinEnv,
  connectionId: string,
  seen: ReadonlySet<string>,
): Promise<number> {
  if (seen.size === 0) return 0;
  const gone = await trx
    .selectFrom("parcels")
    .innerJoin("parcel_connections", "parcel_connections.parcel_id", "parcels.id")
    .selectAll("parcels")
    .where("parcel_connections.connection_id", "=", connectionId)
    .where("parcel_connections.role", "=", "primary")
    .where("parcel_connections.missing_since", "is not", null)
    .where("parcels.removed_at", "is", null)
    .where("parcels.delivered", "=", 0)
    .where("parcels.id", "not in", [...seen])
    .execute();
  if (gone.length === 0) return 0;
  const links = await trx
    .selectFrom("order_parcels as line")
    .innerJoin("order_parcels as other", "other.order_id", "line.order_id")
    .select(["line.parcel_id as line_id", "other.parcel_id as shipment_id"])
    .where(
      "line.parcel_id",
      "in",
      gone.map((row) => row.id),
    )
    .where("other.parcel_id", "in", [...seen])
    .execute();
  if (links.length === 0) return 0;
  const listed = await trx
    .selectFrom("parcels")
    .selectAll()
    .where(
      "id",
      "in",
      links.map((link) => link.shipment_id),
    )
    .execute();
  const titles = await titlesOf(
    trx,
    [...gone, ...listed].map((row) => row.id),
  );
  // Only a parcel that looks like an order line is folded (AU-1-70): filed under the shop itself
  // and without a single carrier scan. A real second shipment with the same item title has its
  // carrier's number or scans, and stays.
  const shop = await trx
    .selectFrom("connections")
    .select("provider")
    .where("id", "=", connectionId)
    .executeTakeFirst();
  const scanned = new Set(
    (
      await trx
        .selectFrom("parcel_events")
        .select("parcel_id")
        .where(
          "parcel_id",
          "in",
          gone.map((row) => row.id),
        )
        .execute()
    ).map((row) => row.parcel_id),
  );
  let folded = 0;
  for (const line of gone) {
    if (line.carrier !== shop?.provider || scanned.has(line.id)) continue;
    const own = titles.get(line.id);
    if (own === undefined || own.size === 0) continue;
    const others = await trx
      .selectFrom("parcel_connections")
      .select("connection_id")
      .where("parcel_id", "=", line.id)
      .where("connection_id", "!=", connectionId)
      .executeTakeFirst();
    if (others !== undefined) continue;
    const shipments = listed.filter(
      (parcel) =>
        links.some((link) => link.line_id === line.id && link.shipment_id === parcel.id) &&
        [...own].every((title) => titles.get(parcel.id)?.has(title) === true),
    );
    const [target] = shipments;
    if (shipments.length !== 1 || target === undefined) continue;
    // The line's own listing ended; the shipment's link stands for the connection now.
    await trx
      .deleteFrom("parcel_connections")
      .where("parcel_id", "=", line.id)
      .where("connection_id", "=", connectionId)
      .execute();
    await foldParcel(trx, env, line, target);
    env.logger.debug({ parcelId: target.id }, "Folded a shipped order line into its shipment.");
    folded += 1;
  }
  return folded;
}
