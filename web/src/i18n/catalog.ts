import { IntlMessageFormat } from "intl-messageformat";

/** A `locales/*.json` file: texts in ICU MessageFormat, nested by area. */
export interface Catalog {
  readonly [key: string]: string | Catalog;
}

type Value = string | number | boolean | null | undefined;
export type Values = Readonly<Record<string, Value>>;

/** A text with values (`{count, plural, …}`); the others are plain strings. `'{'x'}'` is no value. */
export const hasValues = (text: string): boolean =>
  text.replaceAll(/'\{[^']*'/gu, "").includes("{");

export function parse(text: string, locale: string): IntlMessageFormat {
  return new IntlMessageFormat(text, locale, undefined, { ignoreTag: true });
}

/** A text as a function of its values. In a `select`, a missing value chooses `none`. */
function formatter(text: string, locale: string): (values: Values) => string {
  let message: IntlMessageFormat | undefined;
  return (values) => {
    message ??= parse(text, locale);
    const given = Object.entries(values).map(([key, value]): [string, string | number] => [
      key,
      typeof value === "number" ? value : String(value ?? "none"),
    ]);
    return String(message.format(Object.fromEntries(given)));
  };
}

/**
 * The texts as the UI uses them: strings, and functions for those with values. A text missing in
 * `translated` is shown in English (`source`).
 */
export function build(source: Catalog, translated: Catalog, locale: string): unknown {
  return Object.fromEntries(
    Object.entries(source).map(([key, text]) => {
      const own = Object.hasOwn(translated, key) ? translated[key] : undefined;
      if (typeof text !== "string") {
        return [key, build(text, typeof own === "object" ? own : {}, locale)];
      }
      const shown = typeof own === "string" && own !== "" ? own : text;
      // English rules for an English text, else its plurals could ask for forms it lacks.
      const write = formatter(shown, shown === text ? "en" : locale);
      return [key, hasValues(text) ? write : shown.includes("'{") ? write({}) : shown];
    }),
  );
}
