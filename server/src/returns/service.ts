import type { Kysely } from "kysely";
import type { Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import type { Return } from "../domain/return.js";
import { loadReturns, localDay } from "./repository.js";

/** Which returns a list shows: those still going on, those finished, or all. */
export const RETURN_VIEWS = ["open", "closed", "all"] as const;
export type ReturnView = (typeof RETURN_VIEWS)[number];

/** Returns as their own resource; read-only, since connections are what change them. */
export class ReturnService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly timeZone: string,
  ) {}

  /** The server's local day: what return-by dates are compared with. */
  today(): string {
    return localDay(this.clock.now(), this.timeZone);
  }

  /** A page of a view, newest first; the view is filtered in SQL (AU-1-27). */
  async list(view: ReturnView, page: { limit: number; offset: number }): Promise<Return[]> {
    return loadReturns(this.db, { ...(view === "all" ? {} : { view }), page }, this.today());
  }

  /** Every return whose return-by day lies in `[from, to]` (`YYYY-MM-DD`), for the calendar. */
  async dueBetween(from: string, to: string): Promise<Return[]> {
    return loadReturns(this.db, { returnBy: { from, to } }, this.today());
  }

  async get(id: string): Promise<Return | undefined> {
    const [found] = await loadReturns(this.db, { ids: [id] }, this.today());
    return found;
  }

  /** These returns; ids hidden or unknown are left out. */
  async byIds(ids: readonly string[]): Promise<Return[]> {
    return loadReturns(this.db, { ids }, this.today());
  }

  async byOrders(orderIds: readonly string[]): Promise<Return[]> {
    return loadReturns(this.db, { orderIds }, this.today());
  }
}
