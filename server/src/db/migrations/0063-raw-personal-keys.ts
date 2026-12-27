import { sql, type Kysely } from "kysely";

/**
 * Stored raw payloads lose personal data under keys carriers named themselves (AU-3-11), as new
 * ones do since `engine/raw-scrub.ts` matches words in keys; the list here is a frozen copy
 * (2026-12-27). Payloads that are not JSON are left alone. The note migration 0049 left for the
 * install service of its time goes too.
 */
const PERSONAL_KEY =
  /receiver|recipient|consignee|addressee|sender|consignor|shipper|customer|firstname|lastname|surname|fullname|address|street|housenumber|postalcode|postcode|zipcode|phone|mobile|email|signature|signatory|signedby|empf(?:ae|ä)nger|absender|versender|kunde|vorname|nachname|adresse|stra(?:ss|ß)e|hausnummer|plz|telefon|unterschrift|destinataire|expediteur|expéditeur|ontvanger|afzender|straat|huisnummer/;

function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, inner]) =>
          typeof inner === "boolean" ||
          !PERSONAL_KEY.test(key.toLowerCase().replace(/[_-]/g, "")),
      )
      .map(([key, inner]) => [key, scrub(inner)]),
  );
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`delete from settings where key = 'migration_0049_dhl_installed'`.execute(db);
  const rows = await sql<{ id: number; payload: string }>`
    select rowid as id, payload from parcel_raw`.execute(db);
  for (const row of rows.rows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.payload);
    } catch {
      continue;
    }
    const payload = JSON.stringify(scrub(parsed));
    if (payload === row.payload) continue;
    await sql`update parcel_raw set payload = ${payload} where rowid = ${row.id}`.execute(db);
  }
}
