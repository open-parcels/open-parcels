import type { Kysely } from "kysely";
import type { Clock } from "../clock.js";
import type { Database, ParcelRow } from "../db/schema.js";
import { appendEvent } from "../events/bus.js";
import { parcelEventPayload } from "../events/payload.js";
import { ParcelRepository, type Presentation } from "../parcels/repository.js";
import { findParcelByAnySpelling } from "./identity.js";

/** Whether a provider id is an installed carrier (not a lookup service). */
export type IsCarrier = (provider: string) => boolean;

/**
 * Whether an email, shop or account naming `named` as the carrier corrects the parcel's carrier:
 * only when the parcel's carrier came from matching its number alone, that is, no source of that
 * carrier ever found it. A lookup service's guess (a SSCC read as FedEx) then gives way to the
 * shop that says "sent with DHL".
 */
async function namedCarrierWins(
  trx: Kysely<Database>,
  isCarrier: IsCarrier,
  existing: { readonly id: string; readonly carrier: string },
  named: string,
): Promise<boolean> {
  if (named === existing.carrier || !isCarrier(named)) return false;
  const found = await trx
    .selectFrom("parcel_connections")
    .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
    .select("parcel_connections.parcel_id")
    .where("parcel_connections.parcel_id", "=", existing.id)
    .where("connections.provider", "=", existing.carrier)
    .where("parcel_connections.answer", "=", "found")
    .executeTakeFirst();
  return found === undefined;
}

/**
 * The parcel an email, shop or account report (not a tracking answer, not a hand-off) means, and
 * the carrier it names when that corrects a guessed one. A report naming a carrier the parcel is
 * not filed under (and has no source of) means the parcel filed under a guessed carrier with the
 * same number, in any spelling (`00` + SSCC or the bare SSCC).
 */
export async function namedCarrier(
  trx: Kysely<Database>,
  isCarrier: IsCarrier,
  report: { readonly carrier: string; readonly trackingNumber: string },
  existing: ParcelRow | undefined,
): Promise<{ existing: ParcelRow | undefined; corrected: string | null }> {
  let parcel = existing;
  if (parcel === undefined) {
    const guessed = await findParcelByAnySpelling(trx, report.trackingNumber);
    if (
      guessed !== undefined &&
      (await namedCarrierWins(trx, isCarrier, guessed, report.carrier))
    ) {
      parcel = guessed;
    }
  }
  const corrected =
    parcel !== undefined && (await namedCarrierWins(trx, isCarrier, parcel, report.carrier))
      ? report.carrier
      : null;
  return { existing: parcel, corrected };
}

/**
 * A parcel removed after its grace and listed again comes back: clients that dropped it on
 * `parcel.removed` need an event to show it again, even when its status did not change (AU-1-14).
 */
export async function announceRevival(
  trx: Kysely<Database>,
  clock: Clock,
  presentation: Presentation,
  parcelId: string,
): Promise<void> {
  const parcel = await new ParcelRepository(trx, presentation).get(parcelId);
  if (parcel === undefined) return;
  await appendEvent(trx, clock, {
    type: parcel.direction === "sending" ? "parcel.sending_registered" : "parcel.registered",
    parcelId,
    payload: parcelEventPayload(parcel),
  });
}
