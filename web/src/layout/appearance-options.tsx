// The language choices, built once for both pickers: the header's language menu on wide screens
// and the phone menu's Language list.
import { Globe } from "lucide-react";
import { Flag } from "../components/Flag";
import {
  chooseLanguage,
  LANGUAGE_CODES,
  LANGUAGES,
  storedLanguageChoice,
  t,
  type LanguageChoice,
} from "../i18n";
import type { MenuOption } from "./menu/Menu";

export interface Choices<T extends string> {
  readonly label: string;
  readonly options: readonly MenuOption<T>[];
  readonly value: T;
  readonly choose: (value: T) => void;
}

export function languageOptions(): Choices<LanguageChoice> {
  return {
    label: t.shell.language,
    options: [
      {
        value: "automatic",
        label: t.shell.languageAutomatic,
        icon: <Globe size={16} aria-hidden="true" />,
      },
      ...LANGUAGE_CODES.map((code, index) => ({
        value: code,
        label: LANGUAGES[code].name,
        icon: <Flag language={code} />,
        lang: code,
        separated: index === 0,
      })),
    ],
    value: storedLanguageChoice(),
    choose: chooseLanguage,
  };
}
