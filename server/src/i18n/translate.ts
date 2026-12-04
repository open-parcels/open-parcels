import type { Language } from "./language.js";
import de from "./locales/providers.de.json" with { type: "json" };
import es from "./locales/providers.es.json" with { type: "json" };
import fr from "./locales/providers.fr.json" with { type: "json" };
import it from "./locales/providers.it.json" with { type: "json" };
import nl from "./locales/providers.nl.json" with { type: "json" };
import pl from "./locales/providers.pl.json" with { type: "json" };

type Table = Readonly<Record<string, string | undefined>>;
export type TranslatedLanguage = Exclude<Language, "en">;
/** The texts of every provider, keyed by provider id (`i18n/<lang>.json` next to its manifest). */
export type ProviderTables = Partial<Readonly<Record<TranslatedLanguage, Table>>>;

/** The core's own provider-facing texts: the sign-in kit, the inbox, the consumers, the demos. */
const CORE: Readonly<Record<TranslatedLanguage, Table>> = { de, es, fr, it, nl, pl };
export const TRANSLATED_LANGUAGES = Object.keys(CORE) as readonly TranslatedLanguage[];
/** Installed providers' own texts (decision record 0006): they travel with each provider. */
const installed = new Map<string, ProviderTables>();

/** Adds (or replaces) a provider's texts; an installed provider brings them with its files. */
export function setProviderTexts(providerId: string, tables: ProviderTables): void {
  installed.set(providerId, tables);
}

export function removeProviderTexts(providerId: string): void {
  installed.delete(providerId);
}

function lookup(language: TranslatedLanguage, text: string): string | undefined {
  if (Object.hasOwn(CORE[language], text)) return CORE[language][text];
  for (const tables of installed.values()) {
    const table = tables[language];
    if (table !== undefined && Object.hasOwn(table, text)) return table[text];
  }
  return undefined;
}

/**
 * A provider's own text (a sign-in flow label, a step text, a form field title) in `language`.
 * Providers write English; the tables are keyed by that English text: the core's, then those the
 * installed providers bring. A text without an entry, such as one a carrier sent, stays English.
 */
export function providerText(language: Language, text: string): string {
  if (language === "en") return text;
  return lookup(language, text) ?? text;
}

/** Whether `text` has an entry in every language; the provider tests check each text with it. */
export function hasProviderText(text: string): boolean {
  return TRANSLATED_LANGUAGES.every((language) => lookup(language, text) !== undefined);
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
