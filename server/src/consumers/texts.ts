import type { Language } from "../i18n/language.js";

/** A date or time for a notification, in the reader's language and the server's time zone. */
export function formatWhen(iso: string, language: Language, timeZone: string): string {
  const whole = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Intl.DateTimeFormat(language === "en" ? "en-GB" : language, {
    timeZone: whole ? "UTC" : timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(whole ? {} : { hour: "2-digit", minute: "2-digit" }),
  }).format(new Date(iso));
}
