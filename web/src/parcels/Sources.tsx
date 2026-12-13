import type { ReactNode } from "react";
import { useSetSourceIgnored } from "../api/queries";
import type { ParcelDetail } from "../api/types";
import { useIsAdmin } from "../auth/session";
import { CarrierLogo, ProviderName, useProviderName } from "../components/CarrierLogo";
import { Timed } from "../components/Time";
import { ErrorNotice } from "../components/ui";
import { t } from "../i18n";
import { CONNECTION_KIND_LABELS } from "../lib/format";
import { timeMark } from "../lib/time-mark";

type Source = ParcelDetail["connections"][number];

/** What a source last said, as a short phrase: found, known but empty, not found, or not yet. */
function answerText(source: Source): string {
  if (source.ignored) return t.parcels.sourceNotAsked;
  return t.parcels.sourceAnswers[source.answer ?? "pending"];
}

/**
 * One source: a tracking source with its tick, any other connection as it reports. Named by its
 * connection's own label, which tells two accounts or keys of one provider apart; the provider's
 * name is its tooltip when the label differs.
 */
function SourceRow(props: {
  readonly source: Source;
  readonly canEdit: boolean;
  readonly busy: boolean;
  readonly onTick: (ignored: boolean) => void;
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
      answerText(source)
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
  const tick = useSetSourceIgnored(parcel.id);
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
                canEdit={canEdit}
                busy={tick.isPending}
                onTick={(ignored) => {
                  tick.mutate({ connectionId: source.connection_id, ignored });
                }}
              />
            ))}
          </ul>
        </>
      )}
      <ErrorNotice error={tick.error} />
    </section>
  );
}
