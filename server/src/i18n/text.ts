import { IntlMessageFormat } from "intl-messageformat";
import { LANGUAGES, type Language } from "./language.js";
import de from "./locales/de.json" with { type: "json" };
import en from "./locales/en.json" with { type: "json" };
import es from "./locales/es.json" with { type: "json" };
import fr from "./locales/fr.json" with { type: "json" };
import it from "./locales/it.json" with { type: "json" };
import nl from "./locales/nl.json" with { type: "json" };
import pl from "./locales/pl.json" with { type: "json" };

/** A `locales/*.json` file: texts in ICU MessageFormat, as in the web UI's catalogs. */
interface Catalog {
  readonly [key: string]: string | Catalog;
}

const CATALOGS: Readonly<Record<Language, Catalog>> = { en, de, es, fr, it, nl, pl };

type Paths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]>}`;
}[keyof T & string];
/** "notifications.title.delivered" */
export type TextKey = Paths<typeof en>;

type Values = Readonly<Record<string, string | number | null>>;

function find(catalog: Catalog, key: string): string | undefined {
  let node: string | Catalog | undefined = catalog;
  for (const part of key.split(".")) node = typeof node === "object" ? node[part] : undefined;
  return typeof node === "string" && node !== "" ? node : undefined;
}

const formats = new Map<string, IntlMessageFormat>();

/** One of the server's own texts. In a `select`, a missing value chooses `none`. */
export function text(language: Language, key: TextKey, values: Values = {}): string {
  const id = `${language} ${key}`;
  let format = formats.get(id);
  if (format === undefined) {
    const own = find(CATALOGS[language], key);
    const locale = own === undefined ? "en" : language;
    format = new IntlMessageFormat(own ?? find(en, key) ?? key, locale, undefined, {
      ignoreTag: true,
    });
    formats.set(id, format);
  }
  const given = Object.entries(values).map(([name, value]) => [name, value ?? "none"] as const);
  return String(format.format(Object.fromEntries(given)));
}

/** A text in every language, for what is built once and answers in the language asked for. */
export function everyLanguage(
  write: (language: Language) => string,
): Readonly<Record<Language, string>> {
  return Object.fromEntries(LANGUAGES.map((language) => [language, write(language)])) as Record<
    Language,
    string
  >;
}
