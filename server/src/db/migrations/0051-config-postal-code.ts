import { sql, type Kysely } from "kysely";

/**
 * One name for a connection's postcode setting, `postalCode` (OP-114, after OP-115): every
 * connection whose stored settings still say `postcode` gets it as `postalCode`, whatever its
 * provider (0036 did Mondial Relay's only; an installed or older provider may have used the
 * other name). A connection that has both keeps its `postalCode` and loses the old key. Settings
 * are stored as plain JSON (only secrets and sessions are encrypted); a value that is not JSON is
 * left alone.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    update connections
    set config = json_set(json_remove(config, '$.postcode'), '$.postalCode',
      json_extract(config, '$.postcode'))
    where json_valid(config) and json_type(config) = 'object'
      and json_type(config, '$.postcode') is not null
      and json_type(config, '$.postalCode') is null
  `.execute(db);
  await sql`
    update connections set config = json_remove(config, '$.postcode')
    where json_valid(config) and json_type(config) = 'object'
      and json_type(config, '$.postcode') is not null
      and json_type(config, '$.postalCode') is not null
  `.execute(db);
}
