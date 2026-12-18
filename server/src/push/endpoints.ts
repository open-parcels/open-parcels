import type { Kysely, Selectable } from "kysely";
import { isoNow, type Clock } from "../clock.js";
import type { Database, PushEndpointTable } from "../db/schema.js";

/** The most endpoints kept: enough for every phone of a household, not a growing pile. */
export const MAX_PUSH_ENDPOINTS = 50;
/** Failed pings in a row after which an endpoint is dropped (the app registers again). */
export const MAX_PUSH_FAILURES = 20;

export type PushEndpointRow = Selectable<PushEndpointTable>;

export interface PushRegistration {
  readonly id: string;
  readonly endpoint: string;
  readonly name: string;
  /** The token login that registers it, if any. */
  readonly loginId: string | null;
}

/**
 * The UnifiedPush endpoints apps register for "sync now" pings (migration 0052). The id is the
 * app's random installation id and works as a capability: whoever knows it may replace or
 * remove the row. Rows of a token login are removed with it by a database trigger.
 */
export class PushEndpointStore {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
  ) {}

  /**
   * Adds or replaces an endpoint. At the cap a new one replaces the one updated longest ago, so
   * stale registrations cannot lock real apps out for good (AU-1-21).
   */
  async put(registration: PushRegistration): Promise<void> {
    const now = isoNow(this.clock);
    return this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom("push_endpoints")
        .select("id")
        .where("id", "=", registration.id)
        .executeTakeFirst();
      if (existing === undefined) {
        const count = await trx
          .selectFrom("push_endpoints")
          .select((eb) => eb.fn.countAll<number>().as("count"))
          .executeTakeFirstOrThrow();
        if (count.count >= MAX_PUSH_ENDPOINTS) {
          const oldest = await trx
            .selectFrom("push_endpoints")
            .select("id")
            .orderBy("updated_at")
            .orderBy("id")
            .limit(count.count - MAX_PUSH_ENDPOINTS + 1)
            .execute();
          await trx
            .deleteFrom("push_endpoints")
            .where(
              "id",
              "in",
              oldest.map((row) => row.id),
            )
            .execute();
        }
      }
      await trx
        .insertInto("push_endpoints")
        .values({
          id: registration.id,
          endpoint: registration.endpoint,
          name: registration.name,
          login_id: registration.loginId,
          created_at: now,
          updated_at: now,
          last_ok_at: null,
          failures: 0,
        })
        .onConflict((oc) =>
          oc.column("id").doUpdateSet({
            endpoint: registration.endpoint,
            name: registration.name,
            login_id: registration.loginId,
            updated_at: now,
            failures: 0,
          }),
        )
        .execute();
    });
  }

  async delete(id: string): Promise<void> {
    await this.db.deleteFrom("push_endpoints").where("id", "=", id).execute();
  }

  async list(): Promise<PushEndpointRow[]> {
    return this.db.selectFrom("push_endpoints").selectAll().orderBy("created_at").execute();
  }

  async get(id: string): Promise<PushEndpointRow | undefined> {
    return this.db.selectFrom("push_endpoints").selectAll().where("id", "=", id).executeTakeFirst();
  }

  /** A ping got through. Only touches the row while it still points at the same endpoint. */
  async succeeded(row: Pick<PushEndpointRow, "id" | "endpoint">): Promise<void> {
    await this.db
      .updateTable("push_endpoints")
      .set({ last_ok_at: isoNow(this.clock), failures: 0 })
      .where("id", "=", row.id)
      .where("endpoint", "=", row.endpoint)
      .execute();
  }

  /** The push service says the endpoint is gone (404, 410). */
  async gone(row: Pick<PushEndpointRow, "id" | "endpoint">): Promise<void> {
    await this.db
      .deleteFrom("push_endpoints")
      .where("id", "=", row.id)
      .where("endpoint", "=", row.endpoint)
      .execute();
  }

  /** A ping failed; the endpoint is dropped after `MAX_PUSH_FAILURES` in a row. */
  async failed(row: Pick<PushEndpointRow, "id" | "endpoint">): Promise<void> {
    await this.db
      .updateTable("push_endpoints")
      .set((eb) => ({ failures: eb("failures", "+", 1) }))
      .where("id", "=", row.id)
      .where("endpoint", "=", row.endpoint)
      .execute();
    await this.db
      .deleteFrom("push_endpoints")
      .where("id", "=", row.id)
      .where("failures", ">=", MAX_PUSH_FAILURES)
      .execute();
  }
}
