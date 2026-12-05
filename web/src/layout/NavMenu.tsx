import { Link, useMatchRoute } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { useDisclosure } from "./useDisclosure";
import { useTopLayer } from "./useTopLayer";

export interface NavMenuEntry {
  readonly to: "/admin" | "/connections";
  readonly label: string;
  readonly icon: LucideIcon;
  /** The page's sections, by their `id`. */
  readonly sections: readonly { readonly hash: string; readonly label: string }[];
}

/** A menu entry that opens a list of its page's sections. */
export function NavMenu({ entry }: { readonly entry: NavMenuEntry }): ReactNode {
  const { open, setOpen, root, button } = useDisclosure<HTMLLIElement>();
  const menu = useRef<HTMLUListElement>(null);
  useTopLayer(open, button, menu);
  const active = useMatchRoute()({ to: entry.to }) !== false;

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
        <ul ref={menu} className="nav-menu-list">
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
