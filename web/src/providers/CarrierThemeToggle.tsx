import type { ReactNode } from "react";
import { useCarriers, useSetCarrierTheme } from "../api/queries";
import { ErrorNotice } from "../components/ui";
import { t } from "../i18n";

/**
 * A provider's "Enable theme" switch: one server-wide setting, shown on its theme's card (Themes)
 * and on its connection cards alike. Nothing for a provider without a carrier theme; readers see
 * it without being able to change it.
 */
export function CarrierThemeToggle(props: {
  readonly provider: string;
  readonly admin: boolean;
}): ReactNode {
  const theme = useCarriers().data?.find((carrier) => carrier.id === props.provider)?.theme;
  const set = useSetCarrierTheme();
  if (theme === undefined || theme === null) return null;
  return (
    <>
      <label className="checkbox" title={t.providers.enableThemeHint}>
        <input
          type="checkbox"
          checked={theme}
          disabled={!props.admin || set.isPending}
          onChange={(event) => {
            set.mutate({ provider: props.provider, enabled: event.target.checked });
          }}
        />
        {t.providers.enableTheme}
      </label>
      <ErrorNotice error={set.error} />
    </>
  );
}
