import { Link, Outlet } from "@tanstack/react-router";
import {
  CalendarDays,
  KeyRound,
  LogIn,
  LogOut,
  Map,
  Package,
  Plug,
  Plus,
  ShoppingBag,
  type LucideIcon,
  Undo2,
} from "lucide-react";
import { Suspense, useState, type ReactNode } from "react";
import { useLiveUpdates, type LiveState } from "../api/events";
import { SetupPage, SignInPage } from "../auth/AuthPages";
import { useSession, useSignOut } from "../auth/session";
import { Toasts } from "../toasts/Toasts";
import { ErrorNotice, Spinner } from "../components/ui";
import { apiUrl } from "../api/fetcher";
import { useThemes } from "../api/queries";
import { useAppearance, useResolvedMode } from "../lib/theme";
import { applyChoice, AUTOMATIC, currentChoice, themeChoices } from "../lib/theme-choices";
import { AddParcelDialog } from "../parcels/AddParcelDialog";
import { BRAND, t } from "../i18n";
import { HeaderMenu } from "./HeaderMenu";
import { LanguagePicker } from "./LanguagePicker";
import { NavMenu, type NavMenuEntry } from "./NavMenu";
import { ReaderNotice } from "./ReaderNotice";

const NAV = [
  { to: "/", label: t.shell.nav.parcels, icon: Package },
  { to: "/map", label: t.shell.nav.map, icon: Map },
  { to: "/orders", label: t.shell.nav.orders, icon: ShoppingBag },
  { to: "/returns", label: t.shell.nav.returns, icon: Undo2 },
  { to: "/calendar", label: t.shell.nav.calendar, icon: CalendarDays },
] as const satisfies readonly {
  to: string;
  label: string;
  icon: LucideIcon;
}[];

const SOURCES: NavMenuEntry = {
  to: "/connections",
  label: t.shell.nav.connections,
  icon: Plug,
  sections: [
    { hash: "connections", label: t.shell.nav.connections },
    { hash: "consumers", label: t.shell.nav.consumers },
    { hash: "providers", label: t.shell.nav.providers },
  ],
};

/** Only the admin sees it. */
const ADMIN: NavMenuEntry = {
  to: "/admin",
  label: t.shell.nav.admin,
  icon: KeyRound,
  sections: [
    { hash: "status", label: t.shell.nav.status },
    { hash: "settings", label: t.shell.nav.settings },
    { hash: "tokens", label: t.shell.nav.tokens },
  ],
};

const LIVE_LABELS: Readonly<Record<LiveState, string>> = t.shell.live;

/** The one theme picker: Automatic, or a theme in one of its variants (`lib/theme-choices.ts`). */
function AppearancePicker(): ReactNode {
  const themes = useThemes();
  const { theme, mode } = useAppearance();
  const resolved = useResolvedMode();
  const choices = themeChoices(themes.data ?? []);
  const value = currentChoice(theme, mode, resolved);
  return (
    <label className="theme-picker">
      <span className="visually-hidden">{t.shell.theme}</span>
      <select
        value={choices.some((choice) => choice.value === value) ? value : AUTOMATIC}
        onChange={(e) => {
          applyChoice(e.target.value);
        }}
      >
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const ROLE_LABELS = t.shell.roles;

export function Shell(): ReactNode {
  const session = useSession();
  const signOut = useSignOut();
  const live = useLiveUpdates(true);
  const [adding, setAdding] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const method = session.data?.method ?? null;
  const admin = session.data?.role === "admin";
  const { logo } = useAppearance();
  const roleLabel = admin
    ? ROLE_LABELS.admin
    : method === "anonymous"
      ? ROLE_LABELS.anonymous
      : ROLE_LABELS.reader;

  const logIn =
    admin || method === "ingress"
      ? null
      : (): void => {
          setSigningIn(true);
        };
  const logOut =
    method !== "session"
      ? null
      : (): void => {
          setSigningIn(false);
          signOut.mutate();
        };

  // Once the admin is logged in, the header's login is done: a later drop to reader (password
  // changed elsewhere) shows the read-only web UI with its Log in button, not the login page.
  if (signingIn && admin) {
    setSigningIn(false);
  }

  // Reading is open (or a reader logged in) and the admin asked to log in from the header.
  if (signingIn && !admin) {
    const back = (): void => {
      setSigningIn(false);
    };
    return session.data?.setup_required === true ? (
      <SetupPage onCancel={back} />
    ) : (
      <SignInPage onCancel={back} />
    );
  }

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        {t.shell.skip}
      </a>
      <header className="topbar">
        <Link to="/" className="brand">
          <img className="brand-logo" src={logo === null ? "favicon.svg" : apiUrl(logo)} alt="" />
          {BRAND}
        </Link>
        <nav aria-label={t.shell.mainNav}>
          <ul className="nav">
            {NAV.map((item) => (
              <li key={item.to}>
                <Link
                  className="nav-item"
                  to={item.to}
                  title={item.label}
                  activeOptions={{ exact: item.to === "/" }}
                  activeProps={{ "aria-current": "page", className: "active" }}
                >
                  <item.icon size={15} aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              </li>
            ))}
            <NavMenu entry={SOURCES} />
            {admin ? <NavMenu entry={ADMIN} /> : null}
          </ul>
        </nav>
        <div className="topbar-tools">
          {admin ? (
            <button
              type="button"
              className="header-link"
              onClick={() => {
                setAdding(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span className="header-add-text">{t.shell.add}</span>
            </button>
          ) : null}
          <span className={`live live-${live}`} role="status" title={t.shell.liveUpdates}>
            <span className="live-text">{LIVE_LABELS[live]}</span>
          </span>
          <div className="topbar-inline">
            <AppearancePicker />
          </div>
          <div className="topbar-inline">
            <LanguagePicker />
          </div>
          <span
            className={`badge role-badge role-${admin ? "admin" : "reader"}`}
            title={admin ? t.shell.mayChange : t.shell.mayRead}
          >
            {roleLabel}
          </span>
          {logIn === null ? null : (
            <button type="button" className="header-link topbar-inline" onClick={logIn}>
              <LogIn size={16} aria-hidden="true" />
              {t.shell.logIn}
            </button>
          )}
          {logOut === null ? null : (
            <button type="button" className="header-link topbar-inline" onClick={logOut}>
              <LogOut size={16} aria-hidden="true" />
              {t.shell.logOut}
            </button>
          )}
          <HeaderMenu onLogIn={logIn} onLogOut={logOut} />
        </div>
      </header>
      <main id="main" className="content">
        {signOut.isError ? <ErrorNotice error={signOut.error} /> : null}
        <ReaderNotice />
        <Suspense fallback={<Spinner />}>
          <Outlet />
        </Suspense>
      </main>
      <Toasts />
      <AddParcelDialog
        open={adding && admin}
        onClose={() => {
          setAdding(false);
        }}
      />
    </div>
  );
}
