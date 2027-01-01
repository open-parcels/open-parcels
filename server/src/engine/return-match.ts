import type { Transaction } from "kysely";
import type { Database, ReturnTable } from "../db/schema.js";
import { awaitingDropOff } from "../domain/return.js";
import type { ReturnSnapshot } from "../provider/snapshot.js";
import { safeUrl } from "./links.js";

/* Which stored return a report is about. */

type Trx = Transaction<Database>;
export type ReturnRow = ReturnTable;

/** Statuses after which nothing more is expected of a return. */
const CLOSED = new Set(["refunded", "rejected", "cancelled"]);

/** A title cut short by a mail or a page ("Some product..."). */
const CUT_SHORT = /(?:\.{2,}|…)\s*$/u;

/** An item title as it is compared: without the dots of a cut, in lower case. */
export function stem(title: string): string {
  return title.replace(CUT_SHORT, "").trim().toLowerCase();
}

/**
 * The order's line a title names. A cut-short title ("Some product…") matches the line it starts;
 * a whole one only itself, so "Phone X" is not taken for "Phone X Case" (AU-1-66).
 */
export function lineOf<Line extends { readonly title: string }>(
  lines: readonly Line[],
  title: string,
): Line | undefined {
  const key = stem(title);
  const cut = CUT_SHORT.test(title);
  return lines.find((line) => (cut ? stem(line.title).startsWith(key) : stem(line.title) === key));
}

/** Whether two titles name one item, either of them possibly cut short. */
function sameTitle(one: string, other: string): boolean {
  return (
    lineOf([{ title: one }], other) !== undefined || lineOf([{ title: other }], one) !== undefined
  );
}

interface KnownItem {
  readonly return_id: string;
  readonly title: string;
  readonly order_item_id: number | null;
}

/** An order's stored returns (newest first) with their items, and the order's lines. */
interface OrderReturns {
  readonly rows: readonly ReturnRow[];
  readonly items: readonly KnownItem[];
  readonly lines: readonly { readonly id: number; readonly title: string }[];
}

function itemsOf(known: OrderReturns, row: ReturnRow): KnownItem[] {
  return known.items.filter((item) => item.return_id === row.id);
}

function shares(known: OrderReturns, row: ReturnRow, report: ReturnSnapshot): boolean {
  return itemsOf(known, row).some((item) =>
    report.items.some((title) => sameTitle(item.title, title)),
  );
}

/**
 * Is the report certainly about other items than this return? Only when every title on both sides
 * is a line of the order, and no line is on both: a title alone may be another wording or language
 * of the same item.
 */
function ofOtherItems(known: OrderReturns, row: ReturnRow, report: ReturnSnapshot): boolean {
  const stored = itemsOf(known, row).map((item) => item.order_item_id);
  const named = report.items.map((title) => lineOf(known.lines, title)?.id ?? null);
  if (stored.length === 0 || named.length === 0) return false;
  if (stored.includes(null) || named.includes(null)) return false;
  return !named.some((id) => stored.includes(id));
}

/**
 * Does the report name a later deadline, a label where this return has none, or another parcel? A
 * different label proves nothing: a return keeps only its last one, and an old mail read again
 * brings an earlier one.
 */
function namesAnother(row: ReturnRow, report: ReturnSnapshot): boolean {
  return (
    (report.returnBy !== null && (row.return_by === null || report.returnBy > row.return_by)) ||
    (safeUrl(report.labelUrl) !== null && row.label_url === null) ||
    (report.tracking !== null && report.tracking.trackingNumber !== row.tracking_number)
  );
}

/**
 * The closed return a report without the shop's id says again. A page or an old mail keeps
 * reporting a finished return; read as a new one it was started, refunded and announced anew on
 * every run (#42). A start is a new return when it names an item, a deadline, a label or a parcel
 * the refunded one does not have, or when the last one was rejected or cancelled.
 */
function reportedAgain(known: OrderReturns, report: ReturnSnapshot): ReturnRow | undefined {
  const closed = known.rows.filter((row) => CLOSED.has(row.status));
  const { status } = report;
  // An old cancellation or rejection is about the return it closed, never about a refunded one.
  if (status === "rejected" || status === "cancelled") {
    const same = closed.filter((row) => row.status === status);
    return same.find((row) => shares(known, row, report)) ?? same[0];
  }
  // A refund for a return that is already complete (a second refund mail) still belongs to it.
  if (status === "refunded") return closed.find((row) => shares(known, row, report)) ?? closed[0];
  const starts = status !== null && awaitingDropOff(status);
  const fits = (row: ReturnRow): boolean => {
    if (starts && (row.status !== "refunded" || namesAnother(row, report))) return false;
    const stored = itemsOf(known, row);
    if (stored.length === 0 || report.items.length === 0) return true;
    const isKnown = (title: string): boolean => stored.some((item) => sameTitle(item.title, title));
    return starts ? report.items.every(isKnown) : report.items.some(isKnown);
  };
  // Without items only the newest return can be meant.
  return (report.items.length === 0 ? closed.slice(0, 1) : closed).find(fits);
}

/**
 * The stored return a report is about: the one with the shop's id; else the order's newest open
 * one (one still without an id adopts the report's) unless it is of other items, else a closed one
 * it says again. None: the report is about a return not stored yet.
 */
export async function findReturn(
  trx: Trx,
  orderId: string,
  report: ReturnSnapshot,
): Promise<ReturnRow | undefined> {
  const rows = await trx
    .selectFrom("returns")
    .selectAll()
    .where("order_id", "=", orderId)
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
  if (rows.length === 0) return undefined;
  if (report.externalRef !== null) {
    const same = rows.find((row) => row.external_ref === report.externalRef);
    if (same !== undefined) return same;
    return rows.find((row) => row.external_ref === null && !CLOSED.has(row.status));
  }
  const [items, lines] = await Promise.all([
    trx
      .selectFrom("return_items")
      .select(["return_id", "title", "order_item_id"])
      .where(
        "return_id",
        "in",
        rows.map((row) => row.id),
      )
      .execute(),
    trx.selectFrom("order_items").select(["id", "title"]).where("order_id", "=", orderId).execute(),
  ]);
  const known: OrderReturns = { rows, items, lines };
  const open = rows.filter((row) => !CLOSED.has(row.status) && !ofOtherItems(known, row, report));
  return open.find((row) => shares(known, row, report)) ?? open[0] ?? reportedAgain(known, report);
}
