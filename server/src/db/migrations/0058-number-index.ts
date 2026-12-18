import { sql, type Kysely } from "kysely";

/**
 * An index on the normalised tracking number (`normalizedNumber` in SQL, as `engine/identity.ts`
 * asks for it), so finding a parcel by a number spelled another way is a lookup, not a scan of
 * every parcel for every snapshot (AU-1-19). The expression must stay the one identity.ts uses.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create index parcels_number_normalised on parcels (upper(replace(replace(replace(replace(tracking_number, ' ', ''), '.', ''), '/', ''), '-', '')))`.execute(
    db,
  );
}
