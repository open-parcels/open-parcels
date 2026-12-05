/**
 * The one menu of the web UI: a trigger button and a popover list (WAI-ARIA menu button pattern).
 * The header's section menus and the language list are built from it.
 *
 * Keyboard: Enter, Space or ArrowDown on the trigger opens it on the first entry, ArrowUp on the
 * last; in the menu ArrowDown/ArrowUp move (wrapping), Home/End jump, a letter jumps to the next
 * entry starting with it, Enter/Space choose, Escape closes and returns to the trigger, Tab closes
 * and moves on. A click outside, the focus leaving it or its anchor scrolling away close it too.
 */
import { Check } from "lucide-react";
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { useAnchoredPopover } from "./placement";

/** How long the menu fades out; the fade in is in CSS. Both are skipped for reduced motion. */
const FADE_MS = 120;

/** What the trigger needs: spread it onto a `<button>`. */
interface MenuTriggerProps {
  readonly ref: Ref<HTMLButtonElement>;
  readonly "aria-haspopup": "menu";
  readonly "aria-expanded": boolean;
  readonly "aria-controls"?: string;
  readonly onClick: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

interface MenuContextValue {
  /** Closes the menu; with `refocus`, the focus goes back to the trigger. */
  readonly close: (refocus: boolean) => void;
}

const MenuContext = createContext<MenuContextValue>({ close: () => undefined });

/** The menu's entries, in order. */
function entries(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>("[role^='menuitem']") ?? []);
}

/** Where a key moves the focus among `count` entries from `index`, or null for other keys. */
function nextIndex(key: string, index: number, count: number): number | null {
  switch (key) {
    case "ArrowDown":
      return (index + 1) % count;
    case "ArrowUp":
      return (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** The next entry after `index` whose text starts with `letter`, or null. */
function typeahead(all: readonly HTMLElement[], index: number, letter: string): number | null {
  const wanted = letter.toLocaleLowerCase();
  for (let step = 1; step <= all.length; step++) {
    const at = (index + step) % all.length;
    if (all[at]?.textContent.trim().toLocaleLowerCase().startsWith(wanted) === true) return at;
  }
  return null;
}

const reducedMotion = (): boolean =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface MenuProps {
  /** The menu's accessible name. */
  readonly label: string;
  /** Draws the trigger; spread the props onto a `<button>`. */
  readonly trigger: (props: MenuTriggerProps) => ReactNode;
  /** What the menu lines up with; the trigger when not given. */
  readonly anchor?: RefObject<HTMLElement | null>;
  readonly children: ReactNode;
}

export function Menu(props: MenuProps): ReactNode {
  // Closed, or open with the focus starting on the first or the last entry.
  const [open, setOpen] = useState<false | "first" | "last">(false);
  const [closing, setClosing] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const close = (refocus: boolean): void => {
    const element = menu.current;
    setOpen(false);
    if (refocus) button.current?.focus();
    if (element === null || typeof element.animate !== "function" || reducedMotion()) return;
    setClosing(true);
    const fade = element.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: FADE_MS,
      easing: "ease-in",
    });
    fade.onfinish = () => {
      setClosing(false);
    };
    fade.oncancel = fade.onfinish;
  };

  useAnchoredPopover(open !== false || closing, props.anchor ?? button, menu, () => {
    close(false);
  });

  const dismiss = useEffectEvent(close);
  useEffect(() => {
    if (open === false) return undefined;
    const all = entries(menu.current);
    (open === "first" ? all[0] : all[all.length - 1])?.focus();
    const inside = (target: EventTarget | null): boolean =>
      target instanceof Node &&
      (menu.current?.contains(target) === true || button.current?.contains(target) === true);
    const outside = (event: Event): void => {
      if (!inside(event.target)) dismiss(false);
    };
    const escape = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      dismiss(true);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const onTriggerKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(event.key === "ArrowDown" ? "first" : "last");
    }
  };

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Tab") {
      close(false);
      return;
    }
    const all = entries(menu.current);
    const index = all.indexOf(document.activeElement as HTMLElement);
    if (event.key === " " && document.activeElement instanceof HTMLAnchorElement) {
      // Space chooses a link entry too, as it does a button.
      event.preventDefault();
      document.activeElement.click();
      return;
    }
    const letter = event.key.length === 1 && /\S/u.test(event.key) ? event.key : null;
    const next =
      letter === null || event.ctrlKey || event.metaKey || event.altKey
        ? nextIndex(event.key, index, all.length)
        : typeahead(all, index, letter);
    if (next !== null) {
      event.preventDefault();
      all[next]?.focus();
    }
  };

  const shown = open !== false || closing;
  return (
    <MenuContext.Provider value={{ close }}>
      {props.trigger({
        ref: button,
        "aria-haspopup": "menu",
        "aria-expanded": open !== false,
        ...(open === false ? {} : { "aria-controls": id }),
        onClick: () => {
          if (open === false) setOpen("first");
          else close(false);
        },
        onKeyDown: onTriggerKey,
      })}
      {shown ? (
        <div
          ref={menu}
          id={id}
          role="menu"
          aria-label={props.label}
          className="menu"
          inert={open === false}
          onKeyDown={onMenuKey}
        >
          {props.children}
        </div>
      ) : null}
    </MenuContext.Provider>
  );
}

/** The leading icon, or an empty slot of the same width so labels line up. */
function Mark({ icon }: { readonly icon: ReactNode }): ReactNode {
  return (
    <span className="menu-item-icon" aria-hidden="true">
      {icon}
    </span>
  );
}

/**
 * An entry: a command (`onSelect`), or a link drawn by the caller with the router's Link and the
 * given props, so it navigates and opens in a new tab like any link. `current` marks the entry for
 * where the user is.
 */
export interface MenuLinkProps {
  readonly role: "menuitem";
  readonly tabIndex: -1;
  readonly className: string;
  /** Closes the menu; the link then goes where it leads. */
  readonly onClick: () => void;
  readonly children: ReactNode;
}

export function MenuItem(props: {
  readonly icon?: ReactNode;
  readonly current?: boolean;
  /** Runs a command entry. */
  readonly onSelect?: () => void;
  readonly link?: (props: MenuLinkProps) => ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const { close } = useContext(MenuContext);
  const current = props.current === true;
  const content = (
    <>
      <Mark icon={props.icon} />
      <span className="menu-item-label">{props.children}</span>
      {current ? <Check className="menu-item-check" size={16} aria-hidden="true" /> : null}
    </>
  );
  if (props.link !== undefined) {
    return props.link({
      role: "menuitem",
      tabIndex: -1,
      className: "menu-item",
      onClick: () => {
        // A link goes elsewhere: the focus follows it, not back to the trigger.
        close(false);
      },
      children: content,
    });
  }
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="menu-item"
      {...(current ? { "aria-current": "true" as const } : {})}
      onClick={() => {
        close(true);
        props.onSelect?.();
      }}
    >
      {content}
    </button>
  );
}

export interface MenuOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
  /** The label's language, when it differs from the page's. */
  readonly lang?: string;
  /** Sets the entry apart from the ones above it with a line. */
  readonly separated?: boolean;
}

/** One of several (`menuitemradio`): the chosen one carries a check. */
export function MenuRadioGroup<T extends string>(props: {
  readonly label: string;
  /** Shows the label as a heading above the entries too. */
  readonly heading?: boolean;
  readonly options: readonly MenuOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}): ReactNode {
  const { close } = useContext(MenuContext);
  return (
    <div role="group" aria-label={props.label}>
      {props.heading === true ? <MenuHeading>{props.label}</MenuHeading> : null}
      {props.options.map((option) => (
        <Fragment key={option.value}>
          {option.separated === true ? <MenuSeparator /> : null}
          <button
            type="button"
            role="menuitemradio"
            tabIndex={-1}
            className="menu-item"
            aria-checked={option.value === props.value}
            {...(option.lang === undefined ? {} : { lang: option.lang })}
            onClick={() => {
              close(true);
              if (option.value !== props.value) props.onChange(option.value);
            }}
          >
            <Mark icon={option.icon} />
            <span className="menu-item-label">{option.label}</span>
            {option.value === props.value ? (
              <Check className="menu-item-check" size={16} aria-hidden="true" />
            ) : null}
          </button>
        </Fragment>
      ))}
    </div>
  );
}

/** A visible title over a group; the group carries the accessible name. */
function MenuHeading({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="menu-heading" aria-hidden="true">
      {children}
    </div>
  );
}

function MenuSeparator(): ReactNode {
  return <div role="separator" className="menu-separator" />;
}
