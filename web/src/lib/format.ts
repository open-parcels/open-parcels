import type { LookupState, ParcelStatus, Connection, ConnectionState } from "../api/types";
import { t } from "../i18n";
import { formatNumber, UI_LOCALE } from "./locale";
import { timeMark } from "./time-mark";
import { UI_TIME_ZONE, wallTime } from "./zone";

export const STATUS_LABELS: Readonly<Record<ParcelStatus, string>> = t.common.parcelStatus;

export const LOOKUP_LABELS: Readonly<Record<LookupState, string>> = t.common.lookupState;

export const CONNECTION_STATE_LABELS: Readonly<Record<ConnectionState, string>> =
  t.common.connectionState;

export const CONNECTION_KIND_LABELS: Readonly<Record<Connection["kind"], string>> =
  t.common.connectionKind;

const locales = UI_LOCALE;
const timeZone = UI_TIME_ZONE;
const dateTime = new Intl.DateTimeFormat(locales, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone,
});
const mediumDate = new Intl.DateTimeFormat(locales, { dateStyle: "medium", timeZone });
const exactTime = new Intl.DateTimeFormat(locales, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "short",
  timeZone,
});
const DAY = { weekday: "short", day: "numeric", month: "short" } as const;
const dateOnly = new Intl.DateTimeFormat(locales, { ...DAY, timeZone });
/** For calendar days, which have no zone: they are formatted as UTC days. */
const plainDay = new Intl.DateTimeFormat(locales, { ...DAY, timeZone: "UTC" });
const timeOnly = new Intl.DateTimeFormat(locales, { timeStyle: "short", timeZone });
const relative = new Intl.RelativeTimeFormat(locales, { numeric: "auto" });
const durationUnits = (["day", "hour", "minute"] as const).map((unit) => ({
  unit,
  format: new Intl.NumberFormat(locales, { style: "unit", unit, unitDisplay: "short" }),
}));

/** "45 min", "3 hr 20 min", "2 days 4 hr": the two largest units of a duration. */
export function formatDuration(minutes: number): string {
  const parts = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  const first = parts.findIndex((value) => value > 0);
  if (first === -1) return durationUnits[2]?.format.format(0) ?? "0";
  return durationUnits
    .slice(first, first + 2)
    .map(({ format }, index) => ({ format, value: parts[first + index] ?? 0 }))
    .filter(({ value }, index) => index === 0 || value > 0)
    .map(({ format, value }) => format.format(Math.round(value)))
    .join(" ");
}

/** The date and time, or the day alone when only that is known: for when a parcel was delivered. */
export function formatMoment(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return (wallTime(date).endsWith("T00:00:00") ? mediumDate : dateTime).format(date);
}

/**
 * A time relative to now ("5 minutes ago"; "yesterday" when only the day is known), and the exact
 * time with its zone for a tooltip. Shown by `Time`.
 */
export function formatAge(value: string, now: number): { text: string; exact: string } {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { text: value, exact: value };
  const wall = wallTime(date);
  if (!wall.endsWith("T00:00:00")) {
    return { text: formatRelative(value, now), exact: exactTime.format(date) };
  }
  const today = wallTime(new Date(now)).slice(0, 10);
  const days = Math.round((Date.parse(wall.slice(0, 10)) - Date.parse(today)) / 86_400_000);
  const text = Math.abs(days) < 2 ? relative.format(days, "day") : formatRelative(value, now);
  return { text, exact: mediumDate.format(date) };
}

/** What a parcel says about its expected delivery, as the API sends it. */
export interface ExpectedDelivery {
  readonly expected_from: string | null;
  readonly expected_to: string | null;
  /** Whole local days in the server's time zone; null when the window has times. */
  readonly expected_days: { readonly from: string; readonly to: string } | null;
}

/** A `YYYY-MM-DD` day, whatever the zone. */
function formatDay(day: string): string {
  return plainDay.format(new Date(`${day}T00:00:00Z`));
}

/** "Delivered 2 hours ago", "Expected Thu 20 Nov", or null when neither is known. */
export function deliveryLine(
  parcel: ExpectedDelivery & { readonly delivered: boolean; readonly delivered_at: string | null },
): string | null {
  if (parcel.delivered) return t.parcels.deliveredAgo({ relative: timeMark(parcel.delivered_at) });
  if (parcel.expected_from === null && parcel.expected_to === null) return null;
  return t.parcels.expected({ when: formatExpected(parcel) });
}

/**
 * The expected delivery: whole days as the server's local days (OP-044), never shifted by the
 * browser's zone; else "Mon 3 Nov, 10:00–12:00", or one side only when the other is missing.
 */
export function formatExpected(parcel: ExpectedDelivery): string {
  const days = parcel.expected_days;
  if (days !== null) {
    return days.from === days.to
      ? formatDay(days.from)
      : `${formatDay(days.from)} – ${formatDay(days.to)}`;
  }
  return formatWindow(parcel.expected_from, parcel.expected_to);
}

/**
 * How far off an expected delivery is: until its window opens, or since it closed. Null while the
 * window is open.
 */
export function formatUntilExpected(
  parcel: Pick<ExpectedDelivery, "expected_from" | "expected_to">,
  now = Date.now(),
): string | null {
  const { expected_from: from, expected_to: to } = parcel;
  if (from === null || to === null) return formatRelative(from ?? to, now);
  if (Date.parse(from) > now) return formatRelative(from, now);
  return Date.parse(to) < now ? formatRelative(to, now) : null;
}

/** "Mon 3 Nov, 10:00–12:00", or one side only when the other is missing. */
export function formatWindow(from: string | null, to: string | null): string {
  if (from === null && to === null) {
    return "—";
  }
  const start = from === null ? null : new Date(from);
  const end = to === null ? null : new Date(to);
  if (start !== null && end !== null) {
    // Whole days come as `expected_days`; a window here always has times.
    const sameDay = wallTime(start).slice(0, 10) === wallTime(end).slice(0, 10);
    return sameDay
      ? `${dateOnly.format(start)}, ${timeOnly.format(start)}–${timeOnly.format(end)}`
      : `${dateOnly.format(start)} – ${dateOnly.format(end)}`;
  }
  const only = start ?? end;
  return only === null ? "—" : dateOnly.format(only);
}

/** Each unit, its length and from when on it is used. */
const DAY_MS = 86_400_000;
const UNITS: readonly (readonly [Intl.RelativeTimeFormatUnit, number, number])[] = [
  ["year", 365 * DAY_MS, 2 * 365 * DAY_MS],
  ["month", 30 * DAY_MS, 60 * DAY_MS],
  ["day", DAY_MS, DAY_MS],
  ["hour", 3_600_000, 3_600_000],
  ["minute", 60_000, 60_000],
];

export function formatRelative(value: string | null | undefined, now = Date.now()): string {
  if (value === null || value === undefined) {
    return t.common.never;
  }
  const diff = new Date(value).getTime() - now;
  if (Number.isNaN(diff)) {
    return value;
  }
  for (const [unit, ms, from] of UNITS) {
    if (Math.abs(diff) >= from) {
      return relative.format(Math.round(diff / ms), unit);
    }
  }
  return t.common.justNow;
}

/**
 * "Found by the carrier 2 days ago, last asked 1 hour ago". Unknown times are left out rather
 * than called "never"; a parcel never asked says so, unless it is found anyway (its carrier's own
 * account or shop lists it), where "not asked yet" would only confuse.
 */
export function describeLookup(
  lookup: {
    readonly state: LookupState;
    readonly since: string | null;
    readonly checked_at: string | null;
  },
  time: (at: string) => string = timeMark,
): string {
  const since = lookup.since === null ? "" : ` ${time(lookup.since)}`;
  const phrase = `${t.common.lookupPhrase[lookup.state]}${since}`;
  if (lookup.checked_at === null) {
    return lookup.state === "found" ? phrase : `${phrase}, ${t.common.notAskedYet}`;
  }
  return `${phrase}, ${t.common.lastAsked({ relative: time(lookup.checked_at) })}`;
}

const plainMoney = new Intl.NumberFormat(UI_LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
});

/** An amount in its currency; a bare number when the currency is unknown, never a guessed one (OP-151). */
export function formatMoney(amount: number, currency: string | null): string {
  if (currency === null) return plainMoney.format(amount);
  try {
    return new Intl.NumberFormat(UI_LOCALE, { style: "currency", currency }).format(amount);
  } catch {
    return plainMoney.format(amount);
  }
}

/** "512 B", "3.4 MB", "120 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${formatNumber(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value < 10 ? 1 : 0;
  const number = new Intl.NumberFormat(UI_LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
  return `${number} ${units[unit] ?? "TB"}`;
}
