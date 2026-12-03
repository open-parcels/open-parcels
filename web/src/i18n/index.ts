import { UI_LOCALE } from "../lib/locale";
import { build, type Catalog } from "./catalog";
import { LANGUAGE } from "./language";
import en from "./locales/en.json";
import type { Messages } from "./messages.generated";

const CATALOGS = import.meta.glob<Catalog>(["./locales/*.json", "!./locales/en.json"], {
  import: "default",
});

/** Only the language of this page load is fetched; without it, the page is in English. */
async function ownCatalog(): Promise<Catalog> {
  if (LANGUAGE === "en") return en;
  try {
    return (await CATALOGS[`./locales/${LANGUAGE}.json`]?.()) ?? en;
  } catch {
    return en;
  }
}

/** The texts of this page load's language: `t.parcels.title`, `t.parcels.stopsAway({ stops: 3 })`. */
export const t = build(en, await ownCatalog(), UI_LOCALE) as Messages;

/** The product name, the same in every language. */
export const BRAND = "Open Parcels";

export {
  chooseLanguage,
  LANGUAGE,
  LANGUAGE_CODES,
  LANGUAGES,
  storedLanguageChoice,
} from "./language";
export type { Language, LanguageChoice } from "./language";
