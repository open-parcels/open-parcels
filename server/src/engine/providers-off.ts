import { sql, type Kysely, type SqlBool } from "kysely";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";

/** The settings key that holds the ids of the providers the admin switched off (#33). */
export const PROVIDERS_OFF = "providers_off";

/**
 * In a query over `connections`: whether the connection's provider is switched off. Its links stay
 * (with the owner's ticks and the back-off), so switching it on again goes on where it stopped.
 */
export const providerIsOff = sql<SqlBool>`exists (
  select 1 from settings as off_setting,
    json_each(
      case
        when json_valid(off_setting.value) and json_type(off_setting.value) = 'array'
        then off_setting.value
        else '[]'
      end
    ) as off_id
  where off_setting.key = ${sql.lit(PROVIDERS_OFF)}
    and off_id.type = 'text'
    and off_id.value = connections.provider
)`;

/**
 * "Not found" for so long counts from now again for the parcels these providers are asked about:
 * nobody asked while they were off, so retention must not archive them before they answer.
 */
export async function restartNotFound(
  db: Kysely<Database>,
  clock: Clock,
  providers: readonly string[],
): Promise<void> {
  await db
    .updateTable("parcels")
    .set({ lookup_since: isoNow(clock) })
    .where("lookup_state", "=", "not_found")
    .where("archived_at", "is", null)
    .where("id", "in", (eb) =>
      eb
        .selectFrom("parcel_connections")
        .innerJoin("connections", "connections.id", "parcel_connections.connection_id")
        .select("parcel_connections.parcel_id")
        .where("connections.provider", "in", providers)
        .where("parcel_connections.ignored", "=", 0),
    )
    .execute();
}
