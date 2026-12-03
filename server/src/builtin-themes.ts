import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadThemeRepo, type LoadedThemes, type Theme } from "./themes/loader.js";

/**
 * The built-in themes (`server/themes/`, listed by its `open-parcels-repo.json`). This module sits
 * at the top of `src`, so `../themes` resolves the same from `src`, `dist` and the
 * bundle (`tools/bundle.ts` copies the folder).
 */
const THEME_DIR = fileURLToPath(new URL("../themes/", import.meta.url));

/**
 * The themes of the official providers repository, one per carrier (`npm run providers` lays them
 * out). They come with the server, but the theme menu offers only those the user installed.
 */
const LIBRARY_DIR = fileURLToPath(new URL("../theme-library/", import.meta.url));

export function loadThemeLibrary(base: Theme): LoadedThemes {
  return loadThemeRepo(LIBRARY_DIR, base);
}

/** The folder of one theme of the library. */
export function libraryFolder(id: string): string {
  return path.join(LIBRARY_DIR, id);
}

/** Loads them once at start-up; a broken default theme stops the start. */
export function loadBuiltInThemes(dir: string = THEME_DIR): LoadedThemes {
  return loadThemeRepo(dir, null);
}
