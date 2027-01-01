import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { useAskSource, useConnections, useSetSourceIgnored } from "../api/queries";
import type { Connection, ParcelDetail } from "../api/types";
import { useIsAdmin } from "../auth/session";
import { CarrierLogo, ProviderName, useProviderName } from "../components/CarrierLogo";
import { Timed } from "../components/Time";
import { ErrorNotice } from "../components/ui";
import { StateCause } from "../connections/StateCause";
import { t } from "../i18n";
import { CONNECTION_KIND_LABELS } from "../lib/format";
import { timeMark } from "../lib/time-mark";

type Source = ParcelDetail["connections"][number];

/** What a source last said, as a short phrase: found, known but empty, not found, or not yet. */
function answerText(source: Source): string {
  if (source.ignored) return t.parcels.sourceNotAsked;
  return t.parcels.sourceAnswers[source.answer ?? "pending"];
}

/** When a ticked tracking source asks next, as a phrase to follow its answer; null if unknown. */
function nextAskText(source: Source): string | null {
  if (source.ignored || source.next_ask_at === null) return null;
  return t.parcels.sourceNextAsk({ relative: timeMark(source.next_ask_at) });
}

/** States a connection asks nothing in, or fails in: an answer may never come. */
const SILENT_STATES: ReadonlySet<Connection["state"]> = new Set([
  "idle",
  "needs_sign_in",
  "error",
  "disabled",
]);

/** Why a source that never answered stays silent, instead of a wait without an end (#29). */
function SilentCause(props: {
  readonly source: Source;
  readonly connection: Connection | undefined;
}): ReactNode {
  const { source, connection } = props;
  if (source.kind !== "tracking" || source.ignored || source.answer !== null) return null;
  if (connection === undefined || !SILENT_STATES.has(connection.state)) return null;
  return (
    <StateCause
      as="div"
      reason={connection.state_reason}
      carrierMessage={connection.carrier_message}
    />
  );
}

/**
 * One source: a tracking source with its tick, any other connection as it reports. Named by its
 * connection's own label, which tells two accounts or keys of one provider apart; the provider's
 * name is its tooltip when the label differs.
 */
function SourceRow(props: {
  readonly source: Source;
  readonly connection: Connection | undefined;
  readonly canEdit: boolean;
  readonly busy: boolean;
  readonly onTick: (ignored: boolean) => void;
  readonly onAsk: () => void;
}): ReactNode {
  const { source } = props;
  const providerName = useProviderName(source.provider);
  const shownName = source.label;
  const name = (
    <>
      <CarrierLogo carrier={source.provider} size={20} />
      <span className="source-name" title={shownName === providerName ? undefined : providerName}>
        {shownName}
      </span>
    </>
  );
  const facts =
    source.kind === "tracking" ? (
      <>
        {answerText(source)}
        {nextAskText(source) === null ? null : <Timed text={nextAskText(source) ?? ""} />}
      </>
    ) : (
      <>
        {CONNECTION_KIND_LABELS[source.kind]}
        {source.read_by === null ? null : (
          <>
            , {t.parcels.readBy} <ProviderName id={source.read_by} />
          </>
        )}
      </>
    );
  return (
    <li className={source.ignored ? "source ignored" : "source"}>
      {source.kind === "tracking" ? (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={!source.ignored}
            disabled={!props.canEdit || props.busy}
            aria-label={t.parcels.askSource({ name: shownName })}
            onChange={(event) => {
              props.onTick(!event.target.checked);
            }}
          />
          {name}
        </label>
      ) : (
        <span className="source-plain">{name}</span>
      )}
      {source.lead ? (
        <span className="chip chip-lead" title={t.parcels.sourceLeadsTitle}>
          {t.parcels.sourceLeads}
        </span>
      ) : null}
      <span className="muted source-facts">
        {facts}
        <Timed text={t.parcels.seen({ relative: timeMark(source.last_seen_at) })} />
      </span>
      {source.kind === "tracking" && !source.ignored && props.canEdit ? (
        <button
          type="button"
          className="button small"
          disabled={props.busy}
          title={t.parcels.askNowTitle({ name: shownName })}
          onClick={props.onAsk}
        >
          <RefreshCw size={14} aria-hidden="true" /> {t.parcels.askNow}
        </button>
      ) : null}
      <SilentCause source={source} connection={props.connection} />
    </li>
  );
}

/**
 * Every source of the parcel (decision record 0008): each tracking provider that takes its number,
 * with a tick to stop or resume asking it about this parcel, and the inboxes, shops and accounts
 * that report it. Its own section, so assistive tech does not read it as part of "Items" (OP-157).
 */
export function Sources({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  const canEdit = useIsAdmin();
  const connections = useConnections().data;
  const tick = useSetSourceIgnored(parcel.id);
  const ask = useAskSource(parcel.id);
  const deferred = ask.data?.deferred_until ?? null;
  const askedName =
    parcel.connections.find((source) => source.connection_id === ask.variables?.connectionId)
      ?.label ?? "";
  const tracking = parcel.connections.some((source) => source.kind === "tracking");
  return (
    <section className="detail-section" aria-labelledby="sources-title">
      <h2 id="sources-title">{t.parcels.sources}</h2>
      {parcel.connections.length === 0 ? (
        <p className="muted">{t.parcels.noSources}</p>
      ) : (
        <>
          {tracking ? <p className="muted sources-hint">{t.parcels.sourcesHint}</p> : null}
          <ul className="plain-list sources">
            {parcel.connections.map((source) => (
              <SourceRow
                key={`${source.connection_id}-${source.role}`}
                source={source}
                connection={connections?.find((entry) => entry.id === source.connection_id)}
                canEdit={canEdit}
                busy={tick.isPending || ask.isPending}
                onTick={(ignored) => {
                  tick.mutate({ connectionId: source.connection_id, ignored });
                }}
                onAsk={() => {
                  ask.mutate({ connectionId: source.connection_id });
                }}
              />
            ))}
          </ul>
        </>
      )}
      {deferred === null ? null : (
        <p className="notice" role="status">
          <Timed
            text={t.parcels.askNowWaiting({ name: askedName, relative: timeMark(deferred) })}
          />
        </p>
      )}
      <ErrorNotice error={tick.error} />
      <ErrorNotice error={ask.error} />
    </section>
  );
}
