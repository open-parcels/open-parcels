import type { ReactNode } from "react";
import { useSwitchProviders } from "../api/installs";
import type { InstalledItem } from "../api/types";
import { ErrorNotice } from "../components/ui";
import { countryName } from "../connections/picker";
import { LANGUAGE, t } from "../i18n";

const isProvider = (item: InstalledItem): boolean => item.kind === "provider";

/** The countries of the installed providers, by name; `*` (worldwide) first. */
function countriesOf(items: readonly InstalledItem[]): string[] {
  const codes = new Set(items.filter(isProvider).flatMap((item) => item.countries));
  return [...codes].sort(
    (a, b) =>
      Number(b === "*") - Number(a === "*") ||
      countryName(a).localeCompare(countryName(b), LANGUAGE),
  );
}

/** One bulk switch; not shown when it would change nothing. */
function BulkButton(props: {
  readonly items: readonly InstalledItem[];
  readonly on: boolean;
  readonly text: (input: { count: number }) => string;
}): ReactNode {
  const change = useSwitchProviders();
  const ids = props.items.filter((item) => item.switched_off === props.on).map((item) => item.id);
  if (ids.length === 0) return null;
  const text = props.text({ count: ids.length });
  return (
    <>
      <button
        type="button"
        className="button"
        disabled={change.isPending}
        onClick={() => {
          if (window.confirm(`${text}?`)) change.mutate({ ids, on: props.on });
        }}
      >
        {text}
      </button>
      <ErrorNotice error={change.error} />
    </>
  );
}

/**
 * Picks a country among the installed providers, and switches the providers of that country, or
 * those of all others, on or off at once (#33). Worldwide ones count as no other country's.
 */
export function InUseFilter(props: {
  readonly all: readonly InstalledItem[];
  readonly shown: readonly InstalledItem[];
  readonly admin: boolean;
  readonly country: string;
  readonly onCountry: (country: string) => void;
}): ReactNode {
  const { all, country } = props;
  const shown = props.shown.filter(isProvider);
  const others = all.filter(
    (item) =>
      isProvider(item) && !item.countries.includes(country) && !item.countries.includes("*"),
  );
  return (
    <div className="actions">
      <label className="footer-picker">
        <span>{t.providers.country}</span>
        <select
          value={country}
          onChange={(event) => {
            props.onCountry(event.target.value);
          }}
        >
          <option value="">{t.providers.allCountries}</option>
          {countriesOf(all).map((code) => (
            <option key={code} value={code}>
              {countryName(code)}
            </option>
          ))}
        </select>
      </label>
      {props.admin && country !== "" ? (
        <>
          <BulkButton items={shown} on={false} text={t.providers.switchOffShown} />
          <BulkButton items={shown} on text={t.providers.switchOnShown} />
          {country === "*" ? null : (
            <BulkButton items={others} on={false} text={t.providers.switchOffOthers} />
          )}
        </>
      ) : null}
    </div>
  );
}

/** "In use" on a provider's card: off, it stays installed but is never asked. */
export function InUseSwitch(props: {
  readonly item: InstalledItem;
  readonly admin: boolean;
}): ReactNode {
  const change = useSwitchProviders();
  return (
    <>
      <label className="checkbox" title={t.providers.inUseHint}>
        <input
          type="checkbox"
          checked={!props.item.switched_off}
          disabled={!props.admin || change.isPending}
          onChange={(event) => {
            change.mutate({ ids: [props.item.id], on: event.target.checked });
          }}
        />
        {t.providers.inUse}
      </label>
      <ErrorNotice error={change.error} />
    </>
  );
}
