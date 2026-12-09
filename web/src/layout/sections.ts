import {
  Activity,
  Bell,
  BookOpen,
  Inbox,
  KeyRound,
  Palette,
  Plug,
  Puzzle,
  Settings,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { useSyncExternalStore } from "react";
import { t } from "../i18n";

interface Section {
  /** The section element's `id`; its heading is `<id>-title`. */
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

/** One long page of several sections, reached from the header's split control. */
export interface SectionGroup {
  readonly to: "/admin" | "/integrations";
  readonly label: string;
  readonly icon: LucideIcon;
  readonly sections: readonly Section[];
  /** Pages of their own listed after the sections, opened in a new tab. */
  readonly links?: readonly GroupLink[];
}

/** A page outside the web UI; `href` is relative to the base, so it works under a prefix too. */
interface GroupLink {
  readonly href: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

export const INTEGRATIONS: SectionGroup = {
  to: "/integrations",
  label: t.shell.nav.integrations,
  icon: Plug,
  sections: [
    { id: "sources", label: t.shell.nav.sources, icon: Inbox },
    { id: "notifications", label: t.shell.nav.notifications, icon: Bell },
    { id: "carrier-plugins", label: t.shell.nav.carrierPlugins, icon: Puzzle },
    { id: "themes", label: t.shell.nav.themes, icon: Palette },
  ],
};

/** Only the admin sees it. */
export const ADMIN: SectionGroup = {
  to: "/admin",
  label: t.shell.nav.admin,
  icon: Settings,
  sections: [
    { id: "settings", label: t.shell.nav.settings, icon: SlidersHorizontal },
    { id: "status", label: t.shell.nav.status, icon: Activity },
    { id: "tokens", label: t.shell.nav.tokens, icon: KeyRound },
  ],
  // The interactive API reference the server serves (server/src/api/docs-page.ts).
  links: [{ href: "api/v1/docs", label: t.shell.nav.apiDocs, icon: BookOpen }],
};

// The section in view on the open sections page (scrollspy), shared by its own section nav and the
// header's menus. Null on any other page.
let current: string | null = null;
const listeners = new Set<() => void>();

export function setCurrentSection(id: string | null): void {
  if (id === current) return;
  current = id;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = (): string | null => current;

export function useCurrentSection(): string | null {
  return useSyncExternalStore(subscribe, snapshot);
}

/**
 * Brings a section into view and moves the focus to its heading, so the keyboard and screen
 * readers continue there instead of at the top of the page.
 */
export function focusSection(id: string): void {
  const section = document.getElementById(id);
  if (section === null) return;
  section.scrollIntoView({ block: "start" });
  const heading = document.getElementById(`${id}-title`);
  if (heading !== null) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  setCurrentSection(id);
}

/** After the router has moved to the section's address, focus it (on the same page). */
export function goToSection(id: string): void {
  requestAnimationFrame(() => {
    focusSection(id);
  });
}
