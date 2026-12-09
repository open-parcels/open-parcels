import type { ReactNode } from "react";
import { useCarriers, useSetCarrierTheme } from "../api/queries";
import { ErrorNotice } from "../components/ui";
import { t } from "../i18n";

/**
 * A provider's "Enable theme" switches, one server-wide setting per carrier theme, shown on the
 * theme's card (Themes; `theme` names it) and on the provider's connection cards (all its themes,
 * each named when there are several). Nothing for a provider without a carrier theme; readers see
 * them without being able to change them.
 */
export function CarrierThemeToggle(props: {
  readonly provider: string;
  readonly theme?: string;
  readonly admin: boolean;
}): ReactNode {
  const themes = useCarriers().data?.find((carrier) => carrier.id === props.provider)?.themes ?? [];
  const set = useSetCarrierTheme();
  const shown = themes.filter((theme) => props.theme === undefined || theme.id === props.theme);
  if (shown.length === 0) return null;
  const named = shown.length > 1;
  return (
    <>
      {shown.map((theme) => (
        <label key={theme.id} className="checkbox" title={t.providers.enableThemeHint}>
          <input
            type="checkbox"
            checked={theme.enabled}
            disabled={!props.admin || set.isPending}
            onChange={(event) => {
              set.mutate({
                provider: props.provider,
                theme: theme.id,
                enabled: event.target.checked,
              });
            }}
          />
          {named ? `${t.providers.enableTheme} (${theme.name})` : t.providers.enableTheme}
        </label>
      ))}
      <ErrorNotice error={set.error} />
    </>
  );
}
