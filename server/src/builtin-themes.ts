import { fileURLToPath } from "node:url";
import { loadThemeRepo, type LoadedThemes } from "./themes/loader.js";

/**
 * The built-in themes (`server/themes/`, listed by its `open-parcels-repo.json`). This module sits
 * at the top of `src`, so `../themes` resolves the same from `src`, `dist` and the
 * bundle (`tools/bundle.ts` copies the folder).
 */
const THEME_DIR = fileURLToPath(new URL("../themes/", import.meta.url));

/**
 * The starter copy of the official repository's items (`npm run providers` lays it out): installed
 * once into the data folder, from then on updated from the repository (`installs/starter.ts`).
 */
export const STARTER_DIR = fileURLToPath(new URL("../starter/", import.meta.url));

/** Loads them once at start-up; a broken default theme stops the start. */
export function loadBuiltInThemes(dir: string = THEME_DIR): LoadedThemes {
  return loadThemeRepo(dir, null);
}
