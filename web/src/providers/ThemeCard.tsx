import { Palette } from "lucide-react";
import type { ReactNode } from "react";
import { apiUrl } from "../api/fetcher";
import { useCarriers } from "../api/queries";
import type { InstalledItem } from "../api/types";
import { BRAND, t } from "../i18n";
import { CarrierThemeToggle } from "./CarrierThemeToggle";

/** A carrier's theme is named after its provider: `carrier_<provider id>`. */
const CARRIER_PREFIX = "carrier_";

function carrierOf(theme: string): string | null {
  return theme.startsWith(CARRIER_PREFIX) ? theme.slice(CARRIER_PREFIX.length) : null;
}

/** `owner/repository` of a repository URL, else the URL as it is. */
function repositoryName(url: string): string {
  try {
    return new URL(url).pathname.replace(/^\/|\/$|\.git$/g, "") || url;
  } catch {
    return url;
  }
}

/**
 * Where a theme comes from: its provider's name for a carrier's theme, open-parcels for a
 * built-in one, else its repository (author and name).
 */
function useOrigin(item: InstalledItem): string {
  const carrier = carrierOf(item.id);
  const provider = useCarriers().data?.find((entry) => entry.id === carrier)?.name;
  if (carrier !== null) return provider ?? item.name;
  if (item.tier === "builtin" || item.repository === null) return BRAND;
  return repositoryName(item.repository);
}

/** A theme's card head: its picture of the parcels page, its name and where it comes from. */
export function ThemeHead(props: {
  readonly item: InstalledItem;
  readonly children: ReactNode;
}): ReactNode {
  const { item } = props;
  const origin = useOrigin(item);
  return (
    <>
      {item.preview === null ? (
        <div className="theme-preview theme-preview-none" aria-hidden="true">
          <Palette size={32} />
        </div>
      ) : (
        <img
          className="theme-preview"
          src={apiUrl(item.preview)}
          alt={t.themes.previewAlt({ name: item.name })}
          width={256}
          height={160}
          loading="lazy"
        />
      )}
      <div className="item-head">
        <div>
          <strong>{item.name}</strong>
          <div className="item-badges">
            <span className="badge theme-origin" title={t.themes.originHint}>
              {origin}
            </span>
            {props.children}
          </div>
        </div>
      </div>
    </>
  );
}

/** A carrier theme's "Enable theme" switch on its card; nothing for other themes. */
export function ThemeSwitch(props: { readonly theme: string; readonly admin: boolean }): ReactNode {
  const carrier = carrierOf(props.theme);
  return carrier === null ? null : <CarrierThemeToggle provider={carrier} admin={props.admin} />;
}
