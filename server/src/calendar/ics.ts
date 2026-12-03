import ical, { ICalCalendarMethod } from "ical-generator";
import { findCarrier, loadRules } from "open-parcels-rules";
import type { Language } from "../i18n/language.js";
import { text, type TextKey } from "../i18n/text.js";
import { costText, dropOffText } from "./ics-texts.js";
import type { CalendarEntry } from "./service.js";

/** A `YYYY-MM-DD` day as a UTC-midnight Date: what an all-day DTSTART/DTEND needs. */
function utcDay(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function summaryOf(language: Language, entry: CalendarEntry, title: string): string {
  switch (entry.kind) {
    case "delivered":
      return text(language, "calendar.delivered", { title });
    case "return_by":
      return text(language, "calendar.returnBy", {
        day: entry.startDate ?? entry.start.slice(0, 10),
        title: entry.title,
      });
    case "expected":
      return title;
  }
}

export interface IcsOptions {
  readonly timeZone: string;
  readonly language: Language;
  readonly publicUrl: URL | undefined;
}

/** The description lines of one event, in the feed's language. */
function descriptionOf(language: Language, entry: CalendarEntry, carrier: string): string[] {
  const label = (
    key: "carrier" | "trackingNumber" | "status" | "pickupPoint" | "order" | "dropOff" | "label",
  ) => text(language, `calendar.${key}`);
  // An entry's kind decides which of the two lists its status is from; the type has both.
  const status = (list: "parcelStatus" | "returnStatus", value: string): string =>
    text(language, `calendar.${list}.${value}` as TextKey);
  if (entry.kind !== "return_by") {
    const lines = [
      `${label("carrier")}: ${carrier}`,
      `${label("trackingNumber")}: ${entry.trackingNumber}`,
      `${label("status")}: ${status("parcelStatus", entry.status)}`,
    ];
    return entry.pickupPoint === null
      ? lines
      : [...lines, `${label("pickupPoint")}: ${entry.pickupPoint}`];
  }
  const cost = costText(language, entry.cost);
  return [
    `${label("order")}: ${entry.trackingNumber}`,
    ...entry.dropOff.map((option) => `${label("dropOff")}: ${dropOffText(language, option)}`),
    ...(cost === null ? [] : [cost]),
    `${label("status")}: ${status("returnStatus", entry.status)}`,
    ...(entry.url === null ? [] : [`${label("label")}: ${entry.url}`]),
  ];
}

/** Renders entries as an iCalendar feed in one language. Event UIDs are stable per parcel. */
export function renderIcs(entries: readonly CalendarEntry[], options: IcsOptions): string {
  const { language } = options;
  const calendar = ical({
    name: text(language, "calendar.feedName"),
    prodId: {
      company: "open-parcels",
      product: "open-parcels",
      language: language.toUpperCase(),
    },
    method: ICalCalendarMethod.PUBLISH,
    // The configured zone is a display hint only. A calendar `timezone` would make the generator
    // write each time as the server process's wall clock under a TZID with no VTIMEZONE, so the
    // feed changed with the container's TZ; timed events are UTC instants instead.
    x: [{ key: "X-WR-TIMEZONE", value: options.timeZone }],
    // Calendar apps re-fetch at their own pace; this asks for at most hourly.
    ttl: 60 * 60,
  });
  for (const entry of entries) {
    const start = new Date(entry.start);
    const end = new Date(entry.end);
    const path =
      entry.parcelId === null ? `orders/${entry.orderId ?? ""}` : `parcels/${entry.parcelId}`;
    const parcelUrl =
      options.publicUrl === undefined ? null : new URL(path, options.publicUrl).toString();
    const carrier = findCarrier(loadRules(), entry.carrier)?.name ?? entry.carrier;
    const title = `${entry.title} (${carrier})`;
    calendar.createEvent({
      id: entry.uid,
      summary: summaryOf(language, entry, title),
      description: descriptionOf(language, entry, carrier).join("\n"),
      ...(entry.allDay && entry.startDate !== null && entry.endDate !== null
        ? {
            allDay: true,
            start: utcDay(entry.startDate),
            end: utcDay(entry.endDate),
            timezone: null,
          }
        : { start, end }),
      ...(entry.pickupPoint === null ? {} : { location: entry.pickupPoint }),
      ...(parcelUrl === null ? {} : { url: parcelUrl }),
    });
  }
  return calendar.toString();
}
