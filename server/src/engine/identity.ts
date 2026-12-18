import { sql, type Kysely } from "kysely";
import type { Database, ParcelRow } from "../db/schema.js";
import { normalizedNumber } from "./accepts.js";

/**
 * The parcel stored for a carrier's number: the one filed under that carrier with that number, else
 * (decision record 0008: every provider that accepts a number is one of its sources) one whose
 * number reads the same once normalised (`normalizedNumber`) and that is filed under the carrier
 * or has a tracking source of it. So an email, a shop's hand-off or a second add naming any of a
 * parcel's sources finds the parcel, whichever source leads it. Oldest first.
 */
export async function findParcelByNumber(
  db: Kysely<Database>,
  carrier: string,
  trackingNumber: string,
): Promise<ParcelRow | undefined> {
  const exact = await db
    .selectFrom("parcels")
    .selectAll()
    .where("carrier", "=", carrier)
    .where("tracking_number", "=", trackingNumber)
    .executeTakeFirst();
  if (exact !== undefined) return exact;
  const number = normalizedNumber(trackingNumber);
  if (number.length === 0) return undefined;
  return (
    db
      .selectFrom("parcels")
      .selectAll()
      // `normalizedNumber` in SQL: stored numbers hold no other whitespace than spaces.
      .where(
        sql<boolean>`upper(replace(replace(replace(replace(${sql.ref("parcels.tracking_number")}, ' ', ''), '.', ''), '/', ''), '-', '')) = ${number}`,
      )
      .where((eb) =>
        eb.or([
          eb("parcels.carrier", "=", carrier),
          eb.exists(
            eb
              .selectFrom("parcel_connections as source")
              .innerJoin("connections as sourced", "sourced.id", "source.connection_id")
              .select("source.parcel_id")
              .whereRef("source.parcel_id", "=", "parcels.id")
              .where("sourced.kind", "=", "tracking")
              .where("sourced.provider", "=", carrier),
          ),
        ]),
      )
      .orderBy((eb) => eb.case().when("parcels.carrier", "=", carrier).then(0).else(1).end())
      .orderBy("parcels.first_seen_at")
      .executeTakeFirst()
  );
}

/**
 * Spellings of one number that name the same parcel across carriers: as normalised, and for a
 * GS1 SSCC its 18 digits with and without DHL's leading `00` (a shop's "Paketnummer" is the bare
 * SSCC, DHL tracks it as `00` + SSCC).
 */
function numberSpellings(trackingNumber: string): string[] {
  const number = normalizedNumber(trackingNumber);
  if (/^00\d{18}$/u.test(number)) return [number, number.slice(2)];
  if (/^\d{18}$/u.test(number)) return [number, `00${number}`];
  return number.length === 0 ? [] : [number];
}

/**
 * The parcel stored under any carrier for one of the number's spellings (`numberSpellings`), oldest
 * first: for an email or shop that names the carrier of a parcel filed under a guessed one.
 */
export async function findParcelByAnySpelling(
  db: Kysely<Database>,
  trackingNumber: string,
): Promise<ParcelRow | undefined> {
  const spellings = numberSpellings(trackingNumber);
  if (spellings.length === 0) return undefined;
  return db
    .selectFrom("parcels")
    .selectAll()
    .where(
      sql<string>`upper(replace(replace(replace(replace(${sql.ref("parcels.tracking_number")}, ' ', ''), '.', ''), '/', ''), '-', ''))`,
      "in",
      spellings,
    )
    .orderBy("parcels.first_seen_at")
    .executeTakeFirst();
}

/** The parcel this tracking connection asked about under this number, by its link. */
export async function askedParcel(
  trx: Kysely<Database>,
  connectionId: string,
  trackingNumber: string,
  carrier: string,
): Promise<ParcelRow | undefined> {
  // One number may be tracked under two carriers (two parcels): the answer the runner filed under
  // a parcel's carrier is that parcel's (AU-1-68); the oldest otherwise.
  return trx
    .selectFrom("parcels")
    .innerJoin("parcel_connections", "parcel_connections.parcel_id", "parcels.id")
    .selectAll("parcels")
    .where("parcel_connections.connection_id", "=", connectionId)
    .where("parcels.tracking_number", "=", trackingNumber)
    .orderBy((eb) => eb.case().when("parcels.carrier", "=", carrier).then(0).else(1).end())
    .orderBy("parcels.first_seen_at")
    .executeTakeFirst();
}
