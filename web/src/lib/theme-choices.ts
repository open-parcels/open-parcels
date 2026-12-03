import { t } from "../i18n";
import { chooseAutomatic, chooseLook, type Mode, type ResolvedMode } from "./theme";

/**
 * One entry of the single theme picker: Automatic, or one fixed look (a theme in one of its
 * variants). `value` is `automatic` or `<theme id>:<light|dark>`.
 */
export interface ThemeChoice {
  readonly value: string;
  readonly label: string;
}

export const AUTOMATIC = "automatic";

/** What the picker needs of a theme: its name and which variants it has. */
interface ThemeLike {
  readonly id: string;
  readonly name: string;
  readonly light: object | null;
  readonly dark: object | null;
}

/** The default theme while the list has not loaded: its two variants are always there. */
const FALLBACK: readonly ThemeLike[] = [
  { id: "default", name: "Open Parcels", light: {}, dark: {} },
];

function variants(theme: ThemeLike): ResolvedMode[] {
  const modes: ResolvedMode[] = [];
  if (theme.light !== null) modes.push("light");
  if (theme.dark !== null) modes.push("dark");
  return modes;
}

/**
 * Automatic first (the default theme, light or dark as the device prefers), then every theme in
 * each of its variants: "Open Parcels · Dark", "Open Parcels · Light", and a theme with one
 * variant by its name alone.
 */
export function themeChoices(list: readonly ThemeLike[]): ThemeChoice[] {
  const themes = list.length === 0 ? FALLBACK : list;
  return [
    { value: AUTOMATIC, label: t.shell.automaticTheme },
    ...themes.flatMap((theme) => {
      const modes = variants(theme);
      return modes.map((mode) => ({
        value: `${theme.id}:${mode}`,
        label:
          modes.length === 1
            ? theme.name
            : t.shell.themeVariant({ theme: theme.name, mode: t.shell.modes[mode] }),
      }));
    }),
  ];
}

/** The picker's value for the settings: Automatic, or the theme in the mode in effect. */
export function currentChoice(theme: string, mode: Mode, resolved: ResolvedMode): string {
  return mode === "automatic" ? AUTOMATIC : `${theme}:${resolved}`;
}

/** Applies a picked entry: Automatic follows the device again; a look is kept as it is. */
export function applyChoice(value: string): void {
  if (value === AUTOMATIC) {
    chooseAutomatic();
    return;
  }
  const split = value.lastIndexOf(":");
  const mode = value.slice(split + 1);
  if (split <= 0 || (mode !== "light" && mode !== "dark")) return;
  chooseLook(value.slice(0, split), mode);
}
