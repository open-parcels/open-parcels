/**
 * The phone header's menu, a sheet along the bottom edge: the account first, then the sections of
 * Integrations (and Admin), then Theme and Language, each opening its list in the sheet. Wider
 * screens show the same controls in the header; CSS picks one.
 */
import { useMatchRoute } from "@tanstack/react-router";
import { Check, ChevronLeft, ChevronRight, LogIn, LogOut, Menu as MenuIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog } from "../components/ui";
import { t } from "../i18n";
import { languageOptions, useThemeOptions, type Choices } from "./appearance-options";
import { SectionLink } from "./SectionLink";
import { useCurrentSection, type SectionGroup } from "./sections";

type View = "main" | "theme" | "language";

function GroupRows(props: { readonly group: SectionGroup; readonly onGo: () => void }): ReactNode {
  const onPage = useMatchRoute()({ to: props.group.to }) !== false;
  const current = useCurrentSection();
  const headingId = `sheet-${props.group.to.slice(1)}`;
  return (
    <section className="sheet-group" aria-labelledby={headingId}>
      <h3 id={headingId} className="sheet-heading">
        <props.group.icon size={14} aria-hidden="true" />
        {props.group.label}
      </h3>
      <ul className="sheet-rows">
        {props.group.sections.map((section) => (
          <li key={section.id}>
            <SectionLink
              group={props.group}
              section={section.id}
              current={onPage && current === section.id}
              className="sheet-row"
              onClick={props.onGo}
            >
              <section.icon size={18} aria-hidden="true" />
              <span className="sheet-row-label">{section.label}</span>
            </SectionLink>
          </li>
        ))}
        {props.group.links?.map((link) => (
          <li key={link.href}>
            <a
              href={link.href}
              target="_blank"
              rel="noopener"
              className="sheet-row"
              onClick={props.onGo}
            >
              <link.icon size={18} aria-hidden="true" />
              <span className="sheet-row-label">{link.label}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One list of choices, as radio buttons, with the way back to the menu. */
function ChoiceList<T extends string>(props: {
  readonly choices: Choices<T>;
  readonly onBack: () => void;
}): ReactNode {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
  }, []);
  return (
    <div className="sheet-view">
      <button ref={back} type="button" className="sheet-back" onClick={props.onBack}>
        <ChevronLeft size={18} aria-hidden="true" />
        {t.shell.back}
      </button>
      <fieldset className="sheet-choices">
        <legend className="sheet-heading">{props.choices.label}</legend>
        {props.choices.options.map((option) => (
          <label
            key={option.value}
            className="sheet-row"
            {...(option.lang === undefined ? {} : { lang: option.lang })}
          >
            <input
              type="radio"
              name={props.choices.label}
              className="visually-hidden"
              checked={option.value === props.choices.value}
              onChange={() => {
                props.choices.choose(option.value);
              }}
            />
            <span className="sheet-row-icon" aria-hidden="true">
              {option.icon}
            </span>
            <span className="sheet-row-label">{option.label}</span>
            {option.value === props.choices.value ? (
              <Check className="menu-item-check" size={18} aria-hidden="true" />
            ) : null}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

/** A row that opens a list of choices, showing the current one. */
function DrillRow<T extends string>(props: {
  readonly choices: Choices<T>;
  readonly focused: boolean;
  readonly onOpen: () => void;
}): ReactNode {
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (props.focused) row.current?.focus();
  }, [props.focused]);
  const chosen = props.choices.options.find((option) => option.value === props.choices.value);
  return (
    <li>
      <button ref={row} type="button" className="sheet-row" onClick={props.onOpen}>
        <span className="sheet-row-label">{props.choices.label}</span>
        <span className="sheet-row-value">{chosen?.label}</span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    </li>
  );
}

export function PhoneMenu(props: {
  readonly groups: readonly SectionGroup[];
  readonly onLogIn: (() => void) | null;
  readonly onLogOut: (() => void) | null;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("main");
  // The drill-in row the focus returns to from its list.
  const [from, setFrom] = useState<View>("main");
  const themes = useThemeOptions();
  const languages = languageOptions();
  const close = (): void => {
    setOpen(false);
    setView("main");
    setFrom("main");
  };
  const back = (): void => {
    setFrom(view);
    setView("main");
  };
  const account =
    (run: () => void): (() => void) =>
    () => {
      close();
      run();
    };

  return (
    <div className="header-menu">
      <button
        type="button"
        className="header-menu-button"
        aria-label={t.shell.menu}
        title={t.shell.menu}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
        }}
      >
        <MenuIcon size={20} aria-hidden="true" />
      </button>
      <Dialog title={t.shell.menu} open={open} onClose={close} sheet>
        {view === "main" ? (
          <div className="sheet-view">
            {props.onLogIn === null && props.onLogOut === null ? null : (
              <ul className="sheet-rows">
                {props.onLogIn === null ? null : (
                  <li>
                    <button type="button" className="sheet-row" onClick={account(props.onLogIn)}>
                      <LogIn size={18} aria-hidden="true" />
                      <span className="sheet-row-label">{t.shell.logIn}</span>
                    </button>
                  </li>
                )}
                {props.onLogOut === null ? null : (
                  <li>
                    <button type="button" className="sheet-row" onClick={account(props.onLogOut)}>
                      <LogOut size={18} aria-hidden="true" />
                      <span className="sheet-row-label">{t.shell.logOut}</span>
                    </button>
                  </li>
                )}
              </ul>
            )}
            {props.groups.map((group) => (
              <GroupRows key={group.to} group={group} onGo={close} />
            ))}
            <ul className="sheet-rows sheet-settings">
              <DrillRow
                choices={themes}
                focused={from === "theme"}
                onOpen={() => {
                  setView("theme");
                }}
              />
              <DrillRow
                choices={languages}
                focused={from === "language"}
                onOpen={() => {
                  setView("language");
                }}
              />
            </ul>
          </div>
        ) : view === "theme" ? (
          <ChoiceList choices={themes} onBack={back} />
        ) : (
          <ChoiceList choices={languages} onBack={back} />
        )}
      </Dialog>
    </div>
  );
}
