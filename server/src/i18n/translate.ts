import type { Language } from "./language.js";
import de from "./locales/providers.de.json" with { type: "json" };
import es from "./locales/providers.es.json" with { type: "json" };
import fr from "./locales/providers.fr.json" with { type: "json" };
import it from "./locales/providers.it.json" with { type: "json" };
import nl from "./locales/providers.nl.json" with { type: "json" };
import pl from "./locales/providers.pl.json" with { type: "json" };

type Table = Readonly<Record<string, string | undefined>>;
const TABLES: Readonly<Record<Exclude<Language, "en">, Table>> = { de, es, fr, it, nl, pl };

/**
 * A provider's own text (a sign-in flow label, a step text, a form field title) in `language`.
 * Providers write English; the tables are keyed by that English text. A text without an entry,
 * such as one a carrier sent, stays English.
 */
export function providerText(language: Language, text: string): string {
  if (language === "en") return text;
  return Object.hasOwn(TABLES[language], text) ? (TABLES[language][text] ?? text) : text;
}

/** Whether `text` has an entry in every table; the provider test checks each text with it. */
export function hasProviderText(text: string): boolean {
  return Object.values(TABLES).every((table) => Object.hasOwn(table, text));
}

/**
 * A JSON Schema with its `title` and `description` texts translated, at every depth. A string under
 * one of those keys is always a text: a field named `title` sits under `properties` as an object.
 */
export function localizeSchema(language: Language, schema: unknown): unknown {
  if (language === "en") return schema;
  if (Array.isArray(schema)) return schema.map((item) => localizeSchema(language, item));
  if (typeof schema !== "object" || schema === null) return schema;
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      (key === "title" || key === "description") && typeof value === "string"
        ? providerText(language, value)
        : localizeSchema(language, value),
    ]),
  );
}
