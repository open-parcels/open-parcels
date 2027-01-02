import { timeMark } from "../lib/time-mark";
import { Timed } from "../components/Time";
import { useState, type ReactNode } from "react";
import {
  useAvailableItems,
  refusedForOtherSource,
  useInstallItem,
  useInstalledItems,
  useRefreshAvailable,
  useRollbackItem,
  useSetAutoUpdate,
  useUninstallItem,
  useUploadItem,
} from "../api/installs";
import type { AvailableItem, InstalledItem, InstallSource } from "../api/types";
import type { GetApiV1ProvidersInstalled200 } from "../api/generated";
import { useIsAdmin } from "../auth/session";
import { useCarriers } from "../api/queries";
import { LogoTile } from "../components/CarrierLogo";
import { Segmented } from "../components/Segmented";
import { ErrorNotice, ReadOnlyHint, Spinner } from "../components/ui";
import { LANGUAGE, t } from "../i18n";
import { InstallDialog } from "./InstallDialog";
import { InUseFilter, InUseSwitch } from "./InUseFilter";
import { ThemeHead, ThemeSwitch } from "./ThemeCard";

type Tab = "installed" | "available";
type Source = "verified" | "community";
type Tier = InstalledItem["tier"];
/** Which section lists an item: the themes, or everything else (Carrier plugins). */
type Shelf = "plugins" | "themes";

/**
 * Cards sort as the footer's theme list does: built-in ones first, then by name as the reader's
 * language sorts, ignoring case and accents (bpost, Česká pošta).
 */
const BY_NAME = new Intl.Collator(LANGUAGE, { sensitivity: "base" });

function byName<T extends { readonly name: string; readonly tier: string }>(
  items: readonly T[],
): T[] {
  const rank = (item: T): number => (item.tier === "builtin" ? 0 : 1);
  return [...items].sort((a, b) => rank(a) - rank(b) || BY_NAME.compare(a.name, b.name));
}

/** Community hits have no kind until checked: they stay with the carrier plugins. */
function onShelf(shelf: Shelf, kind: InstalledItem["kind"] | null): boolean {
  return (kind === "theme") === (shelf === "themes");
}

function TierBadge({ tier }: { readonly tier: Tier }): ReactNode {
  return (
    <span className={`badge tier-${tier}`} title={t.providers.tierHint[tier]}>
      {tier === "community" ? "⚠ " : null}
      {t.providers.tier[tier]}
    </span>
  );
}

/** A provider's or consumer's logo (else its initials), name and badges. */
function ItemHead(props: {
  readonly id: string | null;
  readonly name: string;
  readonly children: ReactNode;
}): ReactNode {
  const logo = useCarriers().data?.find((carrier) => carrier.id === props.id)?.logo ?? null;
  return (
    <div className="item-head">
      <LogoTile carrier={props.id ?? props.name} name={props.name} logo={logo} size={36} />
      <div>
        <strong>{props.name}</strong>
        <div className="item-badges">{props.children}</div>
      </div>
    </div>
  );
}

function InstalledRow(props: { readonly item: InstalledItem; readonly admin: boolean }): ReactNode {
  const { item } = props;
  const autoUpdate = useSetAutoUpdate();
  const uninstall = useUninstallItem();
  const install = useInstallItem();
  const rollback = useRollbackItem();
  return (
    <li className={`card stack install-${item.tier}${item.kind === "theme" ? " theme-card" : ""}`}>
      {item.kind === "theme" ? (
        <ThemeHead item={item}>
          <TierBadge tier={item.tier} />
        </ThemeHead>
      ) : (
        <ItemHead id={item.id} name={item.name}>
          <span className="badge">{t.providers.kind[item.kind]}</span>
          {item.declarative ? (
            <span className="badge" title={t.providers.declarativeHint}>
              {t.providers.declarative}
            </span>
          ) : null}
          <TierBadge tier={item.tier} />
        </ItemHead>
      )}
      {item.reads_email_from.length === 0 ? null : (
        <p className="muted">
          {t.providers.readsEmailFrom({
            domains: item.reads_email_from.map((domain) => domain.replace(/^\./u, "")).join(", "),
          })}
        </p>
      )}
      {item.repository === null ? null : (
        <p className="muted">
          {item.repository}
          {item.version === null ? null : ` · ${t.providers.version({ version: item.version })}`}
        </p>
      )}
      {item.blocked === null ? null : (
        <p className="notice notice-warning">{t.providers.blocked({ reason: item.blocked })}</p>
      )}
      {item.update === null ? null : (
        <p className="notice notice-warning">
          {t.providers.updateAsks({
            version: item.update.version,
            adds: item.update.adds.join(", "),
          })}
        </p>
      )}
      <div className="actions">
        {item.kind === "provider" ? <InUseSwitch item={item} admin={props.admin} /> : null}
        {item.auto_update_fixed ? null : (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={item.auto_update}
              disabled={!props.admin || autoUpdate.isPending}
              onChange={(event) => {
                autoUpdate.mutate({ kind: item.kind, id: item.id, on: event.target.checked });
              }}
            />
            {t.providers.autoUpdate}
          </label>
        )}
        {item.kind === "theme" ? <ThemeSwitch theme={item.id} admin={props.admin} /> : null}
        {props.admin && item.update !== null && item.repository !== null ? (
          <button
            type="button"
            className="button primary"
            disabled={install.isPending}
            onClick={() => {
              if (item.update === null || item.repository === null) return;
              const { kind, id, repository, tier, update } = item;
              const source = tier === "verified" || tier === "community" ? tier : "url";
              install.mutate({ url: repository, ref: update.commit, kind, id, source });
            }}
          >
            {t.providers.updateAnyway}
          </button>
        ) : null}
        {props.admin && item.previous_version !== null ? (
          <button
            type="button"
            className="button"
            disabled={rollback.isPending}
            onClick={() => {
              rollback.mutate({ kind: item.kind, id: item.id });
            }}
          >
            {t.providers.rollback({ version: item.previous_version })}
          </button>
        ) : null}
        {props.admin && item.tier !== "builtin" ? (
          <button
            type="button"
            className="button"
            disabled={uninstall.isPending}
            onClick={() => {
              if (window.confirm(t.providers.uninstallQuestion({ name: item.name }))) {
                uninstall.mutate({ kind: item.kind, id: item.id });
              }
            }}
          >
            {t.providers.uninstall}
          </button>
        ) : null}
      </div>
      <ErrorNotice error={autoUpdate.error ?? uninstall.error ?? install.error ?? rollback.error} />
    </li>
  );
}

function InstalledTab(props: {
  readonly shelf: Shelf;
  readonly admin: boolean;
  readonly query: string;
}): ReactNode {
  const installed = useInstalledItems();
  const [country, setCountry] = useState("");
  const data = installed.data;
  if (data === undefined)
    return installed.isPending ? <Spinner /> : <ErrorNotice error={installed.error} />;
  const needle = props.query.trim().toLowerCase();
  const items = byName(data.items).filter(
    (item) =>
      onShelf(props.shelf, item.kind) &&
      (country === "" || item.countries.includes(country)) &&
      (needle === "" || `${item.name} ${item.id}`.toLowerCase().includes(needle)),
  );
  return (
    <div className="stack">
      {data.remote ? null : <p className="notice notice-warning">{t.providers.remoteOff}</p>}
      <OfficialSetNotice status={data.official_set} />
      {data.registry.error === null ? null : (
        <p className="notice notice-warning">
          {t.providers.registryError({ error: data.registry.error })}
        </p>
      )}
      {data.registry.stale_days > 0 ? (
        <p className="notice notice-warning">
          {t.providers.registryStale({ days: data.registry.stale_days })}
        </p>
      ) : null}
      {props.shelf === "plugins" ? (
        <InUseFilter
          all={data.items}
          shown={items}
          admin={props.admin}
          country={country}
          onCountry={setCountry}
        />
      ) : null}
      {items.length === 0 ? (
        <p className="muted">{t.providers.empty}</p>
      ) : (
        <ul className={`plain-list item-grid${props.shelf === "themes" ? " theme-grid" : ""}`}>
          {items.map((item) => (
            <InstalledRow key={`${item.kind}/${item.id}`} item={item} admin={props.admin} />
          ))}
        </ul>
      )}
    </div>
  );
}

function AvailableRow(props: {
  readonly item: AvailableItem;
  readonly admin: boolean;
  /** Opens the repository's check. */
  readonly onCheck: (item: AvailableItem) => void;
}): ReactNode {
  const { item, onCheck } = props;
  return (
    <li className={`card stack install-${item.tier}`}>
      <ItemHead id={item.id} name={item.name}>
        {item.kind === null ? null : <span className="badge">{t.providers.kind[item.kind]}</span>}
        <TierBadge tier={item.tier} />
        {item.stars === null ? null : (
          <span className="muted">{t.providers.stars({ count: item.stars })}</span>
        )}
      </ItemHead>
      {item.description === null ? null : <p className="muted">{item.description}</p>}
      <p className="muted">
        {item.repository}
        {item.version === null ? null : ` · ${t.providers.version({ version: item.version })}`}
      </p>
      {item.similar_to === null ? null : (
        <p className="notice notice-warning">{t.providers.similarTo({ id: item.similar_to })}</p>
      )}
      {props.admin ? (
        <div className="actions">
          <button
            type="button"
            className="button"
            disabled={item.installed}
            onClick={() => {
              onCheck(item);
            }}
          >
            {item.installed ? t.providers.installed : t.providers.details}
          </button>
        </div>
      ) : null}
    </li>
  );
}

function AvailableTab(props: {
  readonly shelf: Shelf;
  readonly admin: boolean;
  readonly query: string;
  readonly onCheck: (item: AvailableItem) => void;
}): ReactNode {
  const [source, setSource] = useState<Source>("verified");
  const available = useAvailableItems(source, true);
  const refresh = useRefreshAvailable();
  const data = available.data;
  const needle = props.query.trim().toLowerCase();
  const items = byName(data?.items ?? []).filter(
    (item) =>
      onShelf(props.shelf, item.kind) &&
      (needle === "" || `${item.name} ${item.repository}`.toLowerCase().includes(needle)),
  );
  const checked = data?.checked_at ?? null;
  return (
    <div className="stack">
      <div className="actions">
        <Segmented
          legend={t.providers.sourceLegend}
          name={`${props.shelf}-install-source`}
          options={[
            { value: "verified", label: t.providers.source.verified },
            { value: "community", label: t.providers.source.community },
          ]}
          value={source}
          onChange={setSource}
        />
        <button
          type="button"
          className="button"
          disabled={refresh.isPending}
          onClick={() => {
            refresh.mutate(source);
          }}
        >
          {t.providers.refresh}
        </button>
      </div>
      <p className="muted">
        {props.shelf === "themes" && source === "community"
          ? t.themes.communityHint
          : t.providers.tierHint[source]}
      </p>
      <ErrorNotice error={available.error ?? refresh.error} />
      {data?.error === null || data === undefined ? null : (
        <p className="notice notice-warning">
          {source === "community"
            ? t.providers.communityError({ error: data.error })
            : t.providers.registryError({ error: data.error })}
        </p>
      )}
      {data === undefined ? (
        available.isPending ? (
          <Spinner />
        ) : null
      ) : items.length === 0 ? (
        <p className="muted">
          {source === "community"
            ? t.providers.empty
            : props.shelf === "themes"
              ? t.themes.verifiedEmpty
              : t.providers.verifiedEmpty}
        </p>
      ) : (
        <ul className="plain-list item-grid">
          {items.map((item) => (
            <AvailableRow
              key={item.repository + (item.id ?? "")}
              item={item}
              admin={props.admin}
              onCheck={props.onCheck}
            />
          ))}
        </ul>
      )}
      {checked === null ? null : (
        <p className="muted">
          <Timed
            text={
              source === "community"
                ? t.providers.communityChecked({ when: timeMark(checked) })
                : t.providers.registryChecked({ when: timeMark(checked) })
            }
          />
        </p>
      )}
    </div>
  );
}

/** Installs from an `.opp` file, for servers without internet access. */
function UploadButton(): ReactNode {
  const upload = useUploadItem();
  return (
    <>
      <label className="button">
        {t.providers.upload}
        <input
          type="file"
          accept=".opp,.tgz"
          className="visually-hidden"
          disabled={upload.isPending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (
              file !== undefined &&
              window.confirm(t.providers.uploadQuestion({ file: file.name }))
            ) {
              upload.mutate(
                { file },
                {
                  onError: (error: unknown) => {
                    // Installed from elsewhere under this id: replace only when confirmed (AU-1-40).
                    if (
                      refusedForOtherSource(error) &&
                      window.confirm(t.providers.replaceQuestion)
                    ) {
                      upload.mutate({ file, replace: true });
                    }
                  },
                },
              );
            }
          }}
        />
      </label>
      <ErrorNotice error={upload.error} />
    </>
  );
}

const SHELVES = {
  plugins: { id: "carrier-plugins", title: t.providers.title, intro: t.providers.intro },
  themes: { id: "themes", title: t.themes.title, intro: t.themes.intro },
} as const;

/**
 * One section of installable items, installed and available, with tiers, install and
 * auto-update: the carrier plugins (providers and consumers), or the themes.
 */
function InstallsSection(props: { readonly shelf: Shelf }): ReactNode {
  const { shelf } = props;
  const { id, title, intro } = SHELVES[shelf];
  const admin = useIsAdmin();
  const [tab, setTab] = useState<Tab>("installed");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<{
    url?: string;
    ref?: string;
    source: InstallSource;
  } | null>(null);
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="stack">
      <div className="page-header">
        <h2 id={`${id}-title`}>{title}</h2>
        {admin && shelf === "plugins" ? (
          <div className="actions">
            <UploadButton />
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setDialog({ source: "url" });
              }}
            >
              {t.providers.installFromUrl}
            </button>
          </div>
        ) : null}
      </div>
      <p className="muted">{intro}</p>
      {admin ? null : <ReadOnlyHint />}
      <div className="actions">
        <Segmented
          legend={t.providers.tabsLegend}
          name={`${id}-tab`}
          options={[
            { value: "installed", label: t.providers.tabs.installed },
            { value: "available", label: t.providers.tabs.available },
          ]}
          value={tab}
          onChange={setTab}
        />
        <input
          type="search"
          aria-label={t.providers.search}
          placeholder={t.providers.search}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
      </div>
      {tab === "installed" ? (
        <InstalledTab shelf={shelf} admin={admin} query={query} />
      ) : (
        <AvailableTab
          shelf={shelf}
          admin={admin}
          query={query}
          onCheck={(item) => {
            setDialog({
              url: item.repository,
              ...(item.commit === null ? {} : { ref: item.commit }),
              source: item.tier,
            });
          }}
        />
      )}
      {dialog === null ? null : (
        <InstallDialog
          {...(dialog.url === undefined ? {} : { initialUrl: dialog.url })}
          {...(dialog.ref === undefined ? {} : { initialRef: dialog.ref })}
          source={dialog.source}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </section>
  );
}

/** Providers and consumers: what brings parcels in and sends news out. */
export function ProvidersPage(): ReactNode {
  return <InstallsSection shelf="plugins" />;
}

/** The themes: one card per theme, with its picture and where it comes from. */
export function ThemesSection(): ReactNode {
  return <InstallsSection shelf="themes" />;
}

/** Installing the official set from its repository (decision record 0007), while it matters. */
function OfficialSetNotice({
  status,
}: {
  readonly status: GetApiV1ProvidersInstalled200["official_set"];
}): ReactNode {
  if (status.state === "checking" || status.state === "installing") {
    return (
      <p className="notice">
        {t.providers.officialSetInstalling}
        {status.progress === null
          ? null
          : ` ${t.providers.officialSetProgress({ done: String(status.progress.done), total: String(status.progress.total) })}`}
      </p>
    );
  }
  if (status.state !== "unreachable") return null;
  return (
    <p className="notice notice-warning">
      <Timed
        text={t.providers.officialSetUnreachable({
          error: status.error ?? "",
          retry: timeMark(status.retry_at),
        })}
      />
    </p>
  );
}
