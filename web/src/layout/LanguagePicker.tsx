import { Check, ChevronDown, Globe } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { Flag } from "../components/Flag";
import {
  chooseLanguage,
  LANGUAGE,
  LANGUAGE_CODES,
  LANGUAGES,
  storedLanguageChoice,
  t,
  type LanguageChoice,
} from "../i18n";
import { useDisclosure } from "./useDisclosure";
import { useTopLayer } from "./useTopLayer";

/** The header's language picker: the current language's flag, opening a list of all. */
export function LanguagePicker(): ReactNode {
  const { open, setOpen, root, button } = useDisclosure<HTMLDivElement>();
  const menu = useRef<HTMLUListElement>(null);
  useTopLayer(open, button, menu);
  const chosen = storedLanguageChoice();
  const option = (choice: LanguageChoice, icon: ReactNode, name: string): ReactNode => (
    <li key={choice}>
      <button
        type="button"
        className="menu-option"
        aria-pressed={choice === chosen}
        {...(choice === "automatic" ? {} : { lang: choice })}
        onClick={() => {
          setOpen(false);
          if (choice !== chosen) chooseLanguage(choice);
        }}
      >
        {icon}
        <span>{name}</span>
        {choice === chosen ? <Check size={16} aria-hidden="true" /> : null}
      </button>
    </li>
  );
  return (
    <div ref={root} className="language-picker">
      <button
        ref={button}
        type="button"
        className="language-button"
        aria-label={`${t.shell.language}: ${LANGUAGES[LANGUAGE].name}`}
        title={t.shell.language}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <Flag language={LANGUAGE} />
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <ul ref={menu} className="nav-menu-list">
          {option("automatic", <Globe size={18} aria-hidden="true" />, t.shell.languageAutomatic)}
          {LANGUAGE_CODES.map((code) =>
            option(code, <Flag language={code} />, LANGUAGES[code].name),
          )}
        </ul>
      ) : null}
    </div>
  );
}
