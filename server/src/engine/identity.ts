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
