// The theme and language choices, built once for every picker: the header's theme select and
// language menu on wide screens, the phone menu's Theme and Language lists.
import { Globe } from "lucide-react";
import { useThemes } from "../api/queries";
import { Flag } from "../components/Flag";
import {
  chooseLanguage,
  LANGUAGE_CODES,
  LANGUAGES,
  storedLanguageChoice,
  t,
  type LanguageChoice,
} from "../i18n";
import { useAppearance, useResolvedMode } from "../lib/theme";
import { AUTOMATIC, applyChoice, currentChoice, themeChoices } from "../lib/theme-choices";
import type { MenuOption } from "./menu/Menu";

export interface Choices<T extends string> {
  readonly label: string;
  readonly options: readonly MenuOption<T>[];
  readonly value: T;
  readonly choose: (value: T) => void;
}

export function useThemeOptions(): Choices<string> {
  const themes = useThemes();
  const { theme, mode } = useAppearance();
  const options = themeChoices(themes.data ?? []);
  const value = currentChoice(theme, mode, useResolvedMode());
  return {
    label: t.shell.theme,
    options,
    value: options.some((option) => option.value === value) ? value : AUTOMATIC,
    choose: applyChoice,
  };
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
