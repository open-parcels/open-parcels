import { timeMark } from "../lib/time-mark";
import { Timed } from "../components/Time";
import { useState, type ReactNode } from "react";
import {
  useAvailableItems,
  useInstallItem,
  useInstalledItems,
  useRefreshAvailable,
  useRollbackItem,
  useSetAutoUpdate,
  useUninstallItem,
  useUploadItem,
} from "../api/installs";
import type { AvailableItem, InstalledItem, InstallSource } from "../api/types";
import { useIsAdmin } from "../auth/session";
import { useCarriers } from "../api/queries";
import { LogoTile } from "../components/CarrierLogo";
import { Segmented } from "../components/Segmented";
import { ErrorNotice, ReadOnlyHint, Spinner } from "../components/ui";
import { t } from "../i18n";
import { InstallDialog } from "./InstallDialog";

type Tab = "installed" | "available";
type Source = "official" | "verified" | "community";
type Tier = InstalledItem["tier"];

function TierBadge({ tier }: { readonly tier: Tier }): ReactNode {
  return (
    <span className={`badge tier-${tier}`} title={t.providers.tierHint[tier]}>
      {tier === "community" ? "⚠ " : null}
      {t.providers.tier[tier]}
    </span>
  );
}

/** A provider's, consumer's or theme's logo (else its initials), name and badges. */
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
    <li className={`card stack install-${item.tier}`}>
      <ItemHead id={item.id} name={item.name}>
        <span className="badge">{t.providers.kind[item.kind]}</span>
        <TierBadge tier={item.tier} />
      </ItemHead>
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

function InstalledTab(props: { readonly admin: boolean; readonly query: string }): ReactNode {
  const installed = useInstalledItems();
  const data = installed.data;
  if (data === undefined)
    return installed.isPending ? <Spinner /> : <ErrorNotice error={installed.error} />;
  const needle = props.query.trim().toLowerCase();
  const items = data.items.filter(
    (item) => needle === "" || `${item.name} ${item.id}`.toLowerCase().includes(needle),
  );
  return (
    <div className="stack">
      {data.remote ? null : <p className="notice notice-warning">{t.providers.remoteOff}</p>}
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
      {items.length === 0 ? (
        <p className="muted">{t.providers.empty}</p>
      ) : (
        <ul className="plain-list item-grid">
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
  /** Opens the repository's check; null: an official theme, installed right away. */
  readonly onCheck: ((item: AvailableItem) => void) | null;
}): ReactNode {
  const { item, onCheck } = props;
  const install = useInstallItem();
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
            disabled={item.installed || install.isPending}
            onClick={() => {
              if (onCheck !== null) {
                onCheck(item);
              } else if (item.kind !== null && item.id !== null) {
                const { kind, id, repository } = item;
                install.mutate({ url: repository, kind, id, source: "official" });
              }
            }}
          >
            {item.installed
              ? t.providers.installed
              : onCheck === null
                ? t.providers.install
                : t.providers.details}
          </button>
        </div>
      ) : null}
      <ErrorNotice error={install.error} />
    </li>
  );
}

function AvailableTab(props: {
  readonly admin: boolean;
  readonly query: string;
  readonly onCheck: (item: AvailableItem) => void;
}): ReactNode {
  const [source, setSource] = useState<Source>("official");
  const available = useAvailableItems(source, true);
  const refresh = useRefreshAvailable();
  const data = available.data;
  const needle = props.query.trim().toLowerCase();
  const items = (data?.items ?? []).filter(
    (item) => needle === "" || `${item.name} ${item.repository}`.toLowerCase().includes(needle),
  );
  const checked = data?.checked_at ?? null;
  return (
    <div className="stack">
      <div className="actions">
        <Segmented
          legend={t.providers.sourceLegend}
          name="install-source"
          options={[
            { value: "official", label: t.providers.source.official },
            { value: "verified", label: t.providers.source.verified },
            { value: "community", label: t.providers.source.community },
          ]}
          value={source}
          onChange={setSource}
        />
        {source === "official" ? null : (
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
        )}
      </div>
      <p className="muted">
        {source === "official" ? t.providers.officialHint : t.providers.tierHint[source]}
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
          {source === "verified" ? t.providers.verifiedEmpty : t.providers.empty}
        </p>
      ) : (
        <ul className="plain-list item-grid">
          {items.map((item) => (
            <AvailableRow
              key={item.repository + (item.id ?? "")}
              item={item}
              admin={props.admin}
              onCheck={source === "official" ? null : props.onCheck}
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
              upload.mutate(file);
            }
          }}
        />
      </label>
      <ErrorNotice error={upload.error} />
    </>
  );
}

/** Providers, themes and consumers: installed and available, tiers, install and auto-update. */
export function ProvidersPage(): ReactNode {
  const admin = useIsAdmin();
  const [tab, setTab] = useState<Tab>("installed");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<{
    url?: string;
    ref?: string;
    source: InstallSource;
  } | null>(null);
  return (
    <section id="providers" aria-labelledby="providers-title" className="stack">
      <div className="page-header">
        <h2 id="providers-title">{t.providers.title}</h2>
        {admin ? (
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
      <p className="muted">{t.providers.intro}</p>
      {admin ? null : <ReadOnlyHint />}
      <div className="actions">
        <Segmented
          legend={t.providers.tabsLegend}
          name="providers-tab"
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
        <InstalledTab admin={admin} query={query} />
      ) : (
        <AvailableTab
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
