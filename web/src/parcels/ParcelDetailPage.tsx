import { timeMark } from "../lib/time-mark";
import { Time, Timed } from "../components/Time";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ExternalLink,
  History,
  MapPin,
  PackageOpen,
} from "lucide-react";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { useParcel, useUpdateParcel } from "../api/queries";
import type { ParcelDetail } from "../api/types";
import { ProviderName, useProviderName } from "../components/CarrierLogo";
import { ParcelPicture } from "../components/EntityPicture";
import { SplitContainer } from "../components/SplitContainer";
import { ErrorNotice, Spinner } from "../components/ui";
import {
  describeLookup,
  formatUntilExpected,
  formatDuration,
  formatExpected,
  formatMoment,
  formatWindow,
  CONNECTION_KIND_LABELS,
  STATUS_LABELS,
} from "../lib/format";
import { ArchivedBadge, LookupBadge } from "./badges";
import { formatDistance, formatSpeed } from "../lib/geo";
import { safeHref } from "../lib/links";
import { apiUrl } from "../api/fetcher";
import { kmToHome } from "./distance";
import { useIsAdmin } from "../auth/session";
import { EditableStatus, EditableTitle, ParcelActions } from "./InlineEdit";
import { ItemList } from "./ItemList";
import { t } from "../i18n";

const LocationMap = lazy(() => import("../map/LocationMap"));

function Facts({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  const carrierPage = safeHref(parcel.url);
  // Rows without a value are left out rather than shown as "—".
  const all: [string, ReactNode][] = [
    [t.parcels.trackingNumber, <span className="mono">{parcel.tracking_number}</span>],
    [t.parcels.carrierSays, parcel.raw_status],
    [
      t.parcels.columnLookup,
      <>
        <LookupBadge state={parcel.lookup.state} />{" "}
        <span className="muted">
          <Timed text={describeLookup(parcel.lookup)} />
        </span>
      </>,
    ],
    [t.parcels.pickupPoint, parcel.pickup_point ?? (parcel.pickup ? t.common.yes : null)],
    [t.parcels.sender, parcel.sender],
    [
      t.parcels.direction,
      parcel.direction === "receiving" ? t.parcels.receiving : t.parcels.sending,
    ],
    [
      t.parcels.orders({ count: parcel.orders.length }),
      parcel.orders.length === 0 ? null : (
        <ul className="plain-list">
          {parcel.orders.map((order) => (
            <li key={order.id}>
              <Link to="/orders/$orderId" params={{ orderId: order.id }}>
                <ProviderName id={order.shop} /> {order.order_number}
              </Link>
            </li>
          ))}
        </ul>
      ),
    ],
    [
      t.parcels.courierSpeed,
      typeof parcel.live?.speed_kmh === "number" ? formatSpeed(parcel.live.speed_kmh) : null,
    ],
    [
      t.parcels.trip,
      parcel.trip === null
        ? null
        : t.parcels.tripValue({
            distance: formatDistance(parcel.trip.distance_km),
            duration: formatDuration(Math.round(parcel.trip.hours * 60)),
            speed: formatSpeed(parcel.trip.speed_kmh),
          }),
    ],
    [t.parcels.columnUpdated, <Time at={parcel.updated_at} />],
  ];
  const rows = all.filter(([, value]) => value !== null && value !== "");
  return (
    <section className="detail-section" aria-labelledby="facts-title">
      <h2 id="facts-title">{t.parcels.details}</h2>
      <dl className="facts">
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {carrierPage === null ? null : (
          <div>
            <dt>{t.parcels.carrierPage}</dt>
            <dd>
              <a href={carrierPage} target="_blank" rel="noreferrer noopener">
                {t.parcels.openOnCarrierSite} <ExternalLink size={12} aria-hidden="true" />
              </a>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

function EtaCard({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  const done = parcel.delivered;
  const km = kmToHome(parcel);
  const away = km === null ? null : t.parcels.away({ distance: formatDistance(km) });
  const planned = parcel.expected_from !== null || parcel.expected_to !== null;
  const details = [formatUntilExpected(parcel), away].filter((part) => part !== null);
  const when = done
    ? parcel.delivered_at === null
      ? "—"
      : formatMoment(parcel.delivered_at)
    : planned
      ? `${formatExpected(parcel)}${details.length === 0 ? "" : ` (${details.join("; ")})`}`
      : away === null
        ? t.parcels.pending
        : t.parcels.pendingAway({ away });
  return (
    <div className={done ? "eta-card done" : "eta-card"}>
      {done ? (
        <CheckCircle2 size={20} aria-hidden="true" />
      ) : (
        <Calendar size={20} aria-hidden="true" />
      )}
      <div>
        <div className="eta-label">
          {done ? t.parcels.deliveryDate : t.parcels.expectedDelivery}
        </div>
        <div className="eta-value">
          <Timed text={when} />
        </div>
      </div>
      {done && parcel.delivery_photo !== null ? (
        <a
          className="delivery-photo"
          href={apiUrl(parcel.delivery_photo)}
          target="_blank"
          rel="noreferrer noopener"
          title={t.parcels.deliveryPhoto}
        >
          <img src={apiUrl(parcel.delivery_photo)} alt={t.parcels.deliveryPhoto} loading="lazy" />
        </a>
      ) : null}
    </div>
  );
}

/** What else the learned arrival matched on: the courier's distance from home, or the place. */
function predictionWhere(prediction: NonNullable<ParcelDetail["prediction"]>): string | null {
  const { step } = prediction;
  if (prediction.basis === "distance" && step.distance_km !== null) {
    return t.parcels.usuallyAway({ distance: formatDistance(step.distance_km) });
  }
  if (prediction.basis === "place" && step.location !== null) {
    return t.parcels.usuallyIn({ place: step.location });
  }
  return null;
}

/** "Usually arrives": learned from earlier parcels, shown when it is far from the expected date. */
function PredictionCard({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  const prediction = parcel.prediction;
  if (parcel.delivered || prediction?.differs !== true) return null;
  const step = prediction.step;
  const stepText =
    step.text ??
    (step.stops_away === null
      ? step.status === null
        ? ""
        : STATUS_LABELS[step.status]
      : step.stops_away === 0
        ? t.parcels.nextStop
        : t.parcels.stopsAway({ stops: step.stops_away }));
  return (
    <div className="eta-card predicted">
      <History size={20} aria-hidden="true" />
      <div>
        <div className="eta-label">{t.parcels.usuallyArrives}</div>
        <div className="eta-value">
          {formatWindow(prediction.from, prediction.to)} (
          <Time at={prediction.at} />)
        </div>
        <div className="eta-basis">
          {t.parcels.usuallyBasis({
            samples: prediction.samples,
            duration: formatDuration(prediction.usual_minutes),
            step: stepText,
            where: predictionWhere(prediction),
          })}
        </div>
      </div>
    </div>
  );
}

type TimelineEntry = ParcelDetail["timeline"][number];

function labelOf(labels: Readonly<Record<string, string>>, value: string | null): string {
  if (value === null) return "";
  return Object.hasOwn(labels, value) ? (labels[value] ?? value) : value;
}

/** What a timeline line says. */
function entryText(entry: TimelineEntry): string {
  const words = t.parcels.timeline;
  switch (entry.kind) {
    case "order":
      return entry.value === "ordered"
        ? words.orderPlaced
        : words.order({ status: labelOf(t.orders.status, entry.value) });
    case "status":
      return entry.status === null ? "" : STATUS_LABELS[entry.status];
    case "tracking":
      return entry.text ?? (entry.status === "delivered" ? words.delivered : "");
    case "live":
      if (entry.stops_away !== null) {
        return entry.stops_away === 0
          ? t.parcels.nextStop
          : t.parcels.stopsAway({ stops: entry.stops_away });
      }
      return entry.value === "delivered"
        ? words.liveDelivered
        : entry.value === "ended"
          ? words.liveEnded
          : words.liveOnTheWay;
    case "return":
      return words.returnStatus({ status: labelOf(t.returns.status, entry.value) });
    case "refund":
      return entry.value === "issued" ? words.refundIssued : words.refundPending;
  }
}

/**
 * The parcel's whole story, newest on top (owner): the order's returns and refunds, the courier
 * map's updates (stops away), the parcel's status changes, the carrier's scans, and the order at
 * the bottom. The server sends
 * it oldest first.
 */
/** Entries shown before "Show more", so a long history does not bury the rest of the page. */
const TIMELINE_PREVIEW = 8;

function Timeline({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  const [all, setAll] = useState(false);
  const newestFirst = [...parcel.timeline].reverse();
  const entries = all ? newestFirst : newestFirst.slice(0, TIMELINE_PREVIEW);
  return (
    <section className="detail-section" aria-labelledby="history-title">
      <h2 id="history-title">{t.parcels.history}</h2>
      {entries.length === 0 ? (
        <div className="empty-state">
          <PackageOpen size={32} aria-hidden="true" />
          <p>{t.parcels.noHistory}</p>
        </div>
      ) : (
        <ol className="timeline">
          {entries.map((entry, index) => (
            <li key={`${entry.at}-${String(index)}`} className={`timeline-${entry.kind}`}>
              <div className="timeline-row">
                <div className="timeline-text">
                  {entryText(entry)}
                  {entry.kind === "tracking" ? (
                    entry.status === null ? null : (
                      <span className="chip">{STATUS_LABELS[entry.status]}</span>
                    )
                  ) : (
                    <span className={`chip chip-${entry.kind}`}>
                      {t.parcels.timeline.kinds[entry.kind]}
                    </span>
                  )}
                </div>
                <Time at={entry.at} />
              </div>
              {entry.location === null ? null : (
                <div className="timeline-location">
                  <MapPin size={12} aria-hidden="true" />
                  {entry.location}
                  {entry.distance_km === null ? null : (
                    <span className="muted" title={t.parcels.legTitle}>
                      {" "}
                      +{formatDistance(entry.distance_km)}
                    </span>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {entries.length < newestFirst.length ? (
        <button
          type="button"
          className="button show-more"
          onClick={() => {
            setAll(true);
          }}
        >
          {t.common.loadMore} ({newestFirst.length - entries.length})
        </button>
      ) : null}
    </section>
  );
}

/**
 * The order's other items: in another parcel, or in one not known yet. Items the server linked to
 * a parcel are told apart by that link; only unlinked ones fall back to the title (OP-151).
 */
export function otherOrderItems<Line extends { title: string; parcel_id: string | null }>(parcel: {
  readonly id: string;
  readonly items: readonly { title: string }[];
  readonly orders: readonly { readonly items: readonly Line[] }[];
}): Line[] {
  const own = new Set(parcel.items.map((item) => item.title));
  return parcel.orders
    .flatMap((order) => order.items)
    .filter((line) =>
      line.parcel_id === null ? !own.has(line.title) : line.parcel_id !== parcel.id,
    );
}

function Items({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  const otherLines = otherOrderItems(parcel);
  return (
    <section className="detail-section" aria-labelledby="items-title">
      <h2 id="items-title">{t.parcels.items}</h2>
      {parcel.items.length === 0 ? (
        <p className="muted">{t.parcels.noItems}</p>
      ) : (
        <ItemList items={parcel.items} />
      )}
      {otherLines.length === 0 ? null : (
        <>
          <h3 className="items-subtitle">{t.parcels.alsoInOrder}</h3>
          <ItemList
            items={otherLines}
            note={(_item, index) =>
              otherLines[index]?.parcel_id === null
                ? t.parcels.parcelNotKnown
                : t.parcels.inAnotherParcel
            }
          />
        </>
      )}
    </section>
  );
}

/** Its own section, so assistive tech does not read the connections as part of "Items" (OP-157). */
function Connections({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  return (
    <section className="detail-section" aria-labelledby="connections-title">
      <h2 id="connections-title">{t.parcels.connections}</h2>
      {parcel.connections.length === 0 ? (
        <p className="muted">{t.parcels.noConnections}</p>
      ) : (
        <ul>
          {parcel.connections.map((connection) => (
            <li key={`${connection.connection_id}-${connection.role}`}>
              {connection.label}{" "}
              <span className="muted">
                ({CONNECTION_KIND_LABELS[connection.kind]}, {connection.role}
                {connection.read_by === null ? null : (
                  <>
                    , {t.parcels.readBy} <ProviderName id={connection.read_by} />
                  </>
                )}
                )
              </span>
              <Timed text={t.parcels.seen({ relative: timeMark(connection.last_seen_at) })} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Titles longer than this get the smaller heading, so they wrap less. */
const LONG_TITLE = 60;

function Header({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  const carrierName = useProviderName(parcel.carrier);
  const update = useUpdateParcel(parcel.id);
  const canEdit = useIsAdmin();
  const markedDelivered = parcel.manual_status === "delivered";
  const long = parcel.display_name.length > LONG_TITLE;
  return (
    <div className="detail-head">
      <ParcelPicture parcel={parcel} size={72} />
      <div className={long ? "detail-head-text long-title" : "detail-head-text"}>
        <div className="muted">{carrierName}</div>
        <EditableTitle parcel={parcel} />
      </div>
      {/* Their own line under the title: never squeezed beside a title of several lines. */}
      <div className="detail-head-bar">
        <div className="detail-head-tags">
          {canEdit ? (
            <button
              type="button"
              className="button small"
              aria-pressed={markedDelivered}
              disabled={update.isPending}
              onClick={() => {
                update.mutate({ manual_status: markedDelivered ? null : "delivered" });
              }}
            >
              {markedDelivered ? t.parcels.markNotDelivered : t.parcels.markDelivered}
            </button>
          ) : null}
          {parcel.archived_at === null ? null : <ArchivedBadge />}
          <EditableStatus parcel={parcel} />
        </div>
        <div className="detail-head-actions">
          <ParcelActions parcel={parcel} />
        </div>
      </div>
      <ErrorNotice error={update.error} />
    </div>
  );
}

function Overview({ parcel }: { readonly parcel: ParcelDetail }): ReactNode {
  return (
    <div className="glass-panel panel">
      <div className="panel-scroll">
        <Header parcel={parcel} />
        <EtaCard parcel={parcel} />
        <PredictionCard parcel={parcel} />
        <Timeline parcel={parcel} />
        <Items parcel={parcel} />
        <Connections parcel={parcel} />
        <Facts parcel={parcel} />
      </div>
    </div>
  );
}

export function ParcelDetailPage({ parcelId }: { readonly parcelId: string }): ReactNode {
  const query = useParcel(parcelId);
  const parcel = query.data;

  return (
    <section aria-labelledby="parcel-title" className="stack">
      <div className="detail-bar">
        <Link to="/" className="back-link">
          <ArrowLeft size={20} aria-hidden="true" /> {t.parcels.allParcels}
        </Link>
      </div>
      <ErrorNotice error={query.error} />
      {parcel === undefined ? (
        query.isPending ? (
          <Spinner />
        ) : null
      ) : (
        <div className="split-page with-bar">
          <SplitContainer
            leftPanel={<Overview parcel={parcel} />}
            rightPanel={
              <div className="glass-panel map-panel">
                <Suspense fallback={<Spinner label={t.parcels.loadingMap} />}>
                  <LocationMap parcel={parcel} />
                </Suspense>
              </div>
            }
          />
        </div>
      )}
    </section>
  );
}
