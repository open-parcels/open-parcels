import type { Kysely } from "kysely";
import type { Database } from "../db/schema.js";
import type { ProviderRegistry } from "../engine/registry.js";
import { carrierThemeIds } from "../provider/manifest.js";
import type { Theme } from "../themes/loader.js";
import type { ThemeCatalog } from "./themes.js";

/** One carrier theme with its "Enable theme" switch. */
export interface CarrierThemeSwitch {
  readonly provider: string;
  readonly theme: Theme;
  readonly enabled: boolean;
}

/**
 * The installed carrier themes of the installed providers, each with its switch (migrations 0043
 * and 0049): the theme's own override when the admin set one, else its provider's row, which a
 * connection of the provider sets.
 */
export async function carrierThemeSwitches(
  db: Kysely<Database>,
  registry: ProviderRegistry,
  themes: ThemeCatalog,
): Promise<CarrierThemeSwitch[]> {
  const on = new Set(
    (await db.selectFrom("carrier_themes").select("provider").execute()).map((row) => row.provider),
  );
  const overrides = new Map(
    (await db.selectFrom("carrier_theme_overrides").selectAll().execute()).map((row) => [
      `${row.provider}/${row.theme}`,
      row.enabled === 1,
    ]),
  );
  const switches: CarrierThemeSwitch[] = [];
  for (const provider of registry.list()) {
    const id = provider.info.id;
    for (const themeId of carrierThemeIds(provider.manifest)) {
      const theme = themes.installedTheme(themeId);
      if (theme === undefined) continue;
      switches.push({
        provider: id,
        theme,
        enabled: overrides.get(`${id}/${themeId}`) ?? on.has(id),
      });
    }
  }
  return switches;
}

/** Sets one theme's switch; false when the provider does not ship that theme. */
export async function setCarrierTheme(
  db: Kysely<Database>,
  registry: ProviderRegistry,
  themes: ThemeCatalog,
  input: { provider: string; theme: string; enabled: boolean },
): Promise<boolean> {
  const provider = registry.get(input.provider);
  if (
    provider === undefined ||
    !carrierThemeIds(provider.manifest).includes(input.theme) ||
    themes.installedTheme(input.theme) === undefined
  ) {
    return false;
  }
  const enabled = input.enabled ? 1 : 0;
  await db
    .insertInto("carrier_theme_overrides")
    .values({ provider: input.provider, theme: input.theme, enabled })
    .onConflict((conflict) => conflict.columns(["provider", "theme"]).doUpdateSet({ enabled }))
    .execute();
  return true;
}
