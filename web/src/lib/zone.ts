/** Zones that say nothing about where someone is: an unset server, or a browser hiding its zone. */
const UNSET_ZONES: ReadonlySet<string> = new Set(["UTC", "Etc/UTC", "GMT"]);

/** The server's zone when one is set, else the browser's. */
export function displayZone(serverZone: string | null, browserZone: string): string {
  if (serverZone === null || UNSET_ZONES.has(serverZone)) return browserZone;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: serverZone }).resolvedOptions().timeZone;
  } catch {
    // The development server leaves the placeholder in the page.
    return browserZone;
  }
}

/**
 * The zone every time in the UI is shown in. The server's wins because privacy-hardened browsers
 * report UTC wherever they are (LibreWolf), which showed every time an hour or two early.
 */
export const UI_TIME_ZONE: string = displayZone(
  document.querySelector<HTMLMetaElement>('meta[name="open-parcels-time-zone"]')?.content ?? null,
  new Intl.DateTimeFormat().resolvedOptions().timeZone,
);

/** The wall clock in `timeZone` at an instant, as `YYYY-MM-DDTHH:MM:SS`. */
export function wallTime(date: Date, timeZone: string = UI_TIME_ZONE): string {
  const parts = new Map(
    new Intl.DateTimeFormat("en", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.get(type) ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}`;
}
