import { useEffect, type ReactNode } from "react";
import { useThemes } from "../api/queries";
import { useSession } from "../auth/session";
import { BRAND, t } from "../i18n";
import { setMode, setTheme, useAppearance, type Mode } from "../lib/theme";
import { setServerSounds, setSounds, useOwnSounds } from "../toasts/sounds";

const DEFAULT_THEME = "default";
const MODES: readonly Mode[] = ["automatic", "light", "dark"];

/** This browser's switch for the sound of messages; locked while the server has sounds off. */
function SoundSwitch(): ReactNode {
  const own = useOwnSounds();
  const allowed = useSession().data?.sounds ?? true;
  useEffect(() => {
    setServerSounds(allowed);
  }, [allowed]);
  return (
    <label className="checkbox" title={allowed ? t.shell.soundsHint : t.shell.soundsServerOff}>
      <input
        type="checkbox"
        checked={own && allowed}
        disabled={!allowed}
        onChange={(event) => {
          setSounds(event.target.checked);
        }}
      />
      {t.shell.sounds}
    </label>
  );
}

/**
 * The footer, on every screen: the two appearance pickers, the theme and its design (Automatic,
 * Light or Dark), and the sound switch. A theme with one variant fixes the design, which then shows it and is locked.
 */
export function AppFooter(): ReactNode {
  const themes = useThemes().data ?? [];
  const { theme, mode, fixed } = useAppearance();
  const options =
    themes.length === 0
      ? [{ id: DEFAULT_THEME, name: BRAND }]
      : themes.map(({ id, name }) => ({ id, name }));
  // A theme no longer offered (uninstalled, switched off) is worn as the default one.
  const chosen = options.some((option) => option.id === theme) ? theme : DEFAULT_THEME;
  return (
    <footer className="app-footer">
      <div className="footer-pickers" role="group" aria-label={t.shell.appearance}>
        <label className="footer-picker">
          <span>{t.shell.theme}</span>
          <select
            value={chosen}
            onChange={(event) => {
              setTheme(event.target.value);
            }}
          >
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label className="footer-picker">
          <span>{t.shell.design}</span>
          <select
            value={fixed ?? mode}
            disabled={fixed !== null}
            {...(fixed === null ? {} : { title: t.shell.designFixed })}
            onChange={(event) => {
              const next = MODES.find((value) => value === event.target.value);
              if (next !== undefined) setMode(next);
            }}
          >
            {MODES.map((value) => (
              <option key={value} value={value}>
                {t.shell.modes[value]}
              </option>
            ))}
          </select>
        </label>
        <SoundSwitch />
      </div>
    </footer>
  );
}
