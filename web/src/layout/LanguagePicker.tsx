import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Flag } from "../components/Flag";
import { LANGUAGE, LANGUAGES, t } from "../i18n";
import { languageOptions } from "./appearance-options";
import { Menu, MenuRadioGroup } from "./menu/Menu";

/** The header's language picker: the current language's flag, opening a list of all. */
export function LanguagePicker(): ReactNode {
  const languages = languageOptions();
  return (
    <div className="language-picker">
      <Menu
        label={t.shell.language}
        trigger={(props) => (
          <button
            {...props}
            type="button"
            className="language-button"
            aria-label={`${t.shell.language}: ${LANGUAGES[LANGUAGE].name}`}
            title={t.shell.language}
          >
            <Flag language={LANGUAGE} />
            <ChevronDown className="menu-chevron" size={14} aria-hidden="true" />
          </button>
        )}
      >
        <MenuRadioGroup
          label={languages.label}
          options={languages.options}
          value={languages.value}
          onChange={languages.choose}
        />
      </Menu>
    </div>
  );
}
