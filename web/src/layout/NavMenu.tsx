import { Link, useMatchRoute } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export interface NavMenuEntry {
  readonly to: "/admin" | "/connections";
  readonly label: string;
  readonly icon: LucideIcon;
  /** The page's sections, by their `id`. */
  readonly sections: readonly { readonly hash: string; readonly label: string }[];
}

/** A menu entry that opens a list of its page's sections. */
export function NavMenu({ entry }: { readonly entry: NavMenuEntry }): ReactNode {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLLIElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const active = useMatchRoute()({ to: entry.to }) !== false;

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: Event): void => {
      if (root.current?.contains(event.target as Node) !== true) setOpen(false);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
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

  return (
    <li ref={root} className="nav-menu">
      <button
        ref={button}
        type="button"
        className={active ? "nav-item active" : "nav-item"}
        title={entry.label}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <entry.icon size={15} aria-hidden="true" />
        <span>{entry.label}</span>
      </button>
      {open ? (
        <ul className="nav-menu-list">
          {entry.sections.map(({ hash, label }) => (
            <li key={hash}>
              <Link
                to={entry.to}
                hash={hash}
                onClick={() => {
                  setOpen(false);
                }}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
