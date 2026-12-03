import DE from "country-flag-icons/react/3x2/DE";
import ES from "country-flag-icons/react/3x2/ES";
import FR from "country-flag-icons/react/3x2/FR";
import GB from "country-flag-icons/react/3x2/GB";
import IT from "country-flag-icons/react/3x2/IT";
import NL from "country-flag-icons/react/3x2/NL";
import PL from "country-flag-icons/react/3x2/PL";
import type { ReactNode } from "react";
import { LANGUAGES, type Language } from "../i18n";

/** Drawn, as Windows has no flag emoji. */
const FLAGS = { DE, ES, FR, GB, IT, NL, PL } as const;

/** A language's flag; its name always stands beside it or in the label. */
export function Flag({ language }: { readonly language: Language }): ReactNode {
  const Image = FLAGS[LANGUAGES[language].flag];
  return <Image className="flag" aria-hidden="true" />;
}
