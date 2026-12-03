/**
 * The languages of the web UI, each with a catalog in `locales/`. `name` is what its speakers call
 * it, `flag` the country flag beside it in the pickers (`components/Flag.tsx`).
 */
export const LANGUAGES = {
  en: { name: "English", flag: "GB" },
  de: { name: "Deutsch", flag: "DE" },
  es: { name: "Español", flag: "ES" },
  fr: { name: "Français", flag: "FR" },
  it: { name: "Italiano", flag: "IT" },
  nl: { name: "Nederlands", flag: "NL" },
  pl: { name: "Polski", flag: "PL" },
} as const satisfies Readonly<Record<string, { name: string; flag: string }>>;
export type Language = keyof typeof LANGUAGES;
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as Language[];
/** "automatic" follows the browser. */
export type LanguageChoice = Language | "automatic";

const STORAGE_KEY = "open-parcels.language";

export function isLanguage(value: string | null | undefined): value is Language {
  return typeof value === "string" && Object.hasOwn(LANGUAGES, value);
}

function base(tag: string): string {
  return tag.split("-")[0]?.toLowerCase() ?? "";
}

export function storedLanguageChoice(): LanguageChoice {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isLanguage(value) ? value : "automatic";
  } catch {
    return "automatic";
  }
}

/** The first supported language the browser asks for; English when it asks for none. */
export function browserLanguage(
  requested: readonly string[] = typeof navigator === "undefined" ? [] : navigator.languages,
  intlLocale: string = new Intl.DateTimeFormat().resolvedOptions().locale,
): Language {
  for (const tag of [...requested, intlLocale]) {
    const language = base(tag);
    if (isLanguage(language)) return language;
  }
  return "en";
}

function resolveLanguage(choice: LanguageChoice): Language {
  return choice === "automatic" ? browserLanguage() : choice;
}

/** The language of this page load. */
export const LANGUAGE: Language = resolveLanguage(storedLanguageChoice());

/** Saves the choice and reloads, so every text and formatter is built once, in one language. */
export function chooseLanguage(choice: LanguageChoice): void {
  try {
    if (choice === "automatic") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Storage blocked: the choice lasts for nothing; the page keeps the browser's language.
  }
  window.location.reload();
}
