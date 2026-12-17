import { Time } from "../components/Time";
import { ParcelPicture } from "../components/EntityPicture";
import { Segmented } from "../components/Segmented";
import { Link } from "@tanstack/react-router";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import type { ReactNode } from "react";
import type { Parcel } from "../api/types";
import { ProviderName, useProviderNames } from "../components/CarrierLogo";
import { DataTable, type TableSearch } from "../components/DataTable";
import { formatExpected } from "../lib/format";
import { timeMark } from "../lib/time-mark";
import { Timed } from "../components/Time";
import { ArchivedBadge, LookupBadge, StatusBadge } from "./badges";
import { t } from "../i18n";

export const PARCEL_FILTERS = ["active", "delivered", "all"] as const;
export type ParcelFilter = (typeof PARCEL_FILTERS)[number];

const FILTER_LABELS: Readonly<Record<ParcelFilter, string>> = {
  active: t.parcels.filterActive,
  delivered: t.parcels.filterDelivered,
  all: t.parcels.filterAll,
};

const column = createColumnHelper<Parcel>();

const COLUMNS = [
  column.accessor((parcel) => parcel.display_name, {
    id: "name",
    header: t.parcels.columnParcel,
    cell: (info) => (
      <Link
        to="/parcels/$parcelId"
        params={{ parcelId: info.row.original.id }}
        className="row-link"
      >
        <ParcelPicture parcel={info.row.original} size={40} />
        <span className="cell-title">
          <strong>{info.getValue()}</strong>
          {info.row.original.label === null ? null : (
            <span className="mono"> {info.row.original.tracking_number}</span>
          )}
          {info.row.original.archived_at === null ? null : (
            <>
              {" "}
              <ArchivedBadge />
            </>
          )}
        </span>
      </Link>
    ),
  }),
  column.accessor("status", {
    id: "status",
    header: t.parcels.columnStatus,
    // `status` is already the effective one: a manual status wins on the server.
    cell: (info) => (
      <StatusBadge status={info.getValue()} manual={info.row.original.manual_status !== null} />
    ),
  }),
  column.accessor((parcel) => parcel.lookup.state, {
    id: "lookup",
    header: t.parcels.columnLookup,
    cell: (info) => <LookupBadge state={info.getValue()} />,
  }),
  column.accessor("carrier", {
    id: "carrier",
    header: t.parcels.columnCarrier,
    cell: (info) => <ProviderName id={info.getValue()} />,
  }),
  column.accessor(
    (parcel) =>
      (parcel.delivered ? parcel.delivered_at : (parcel.expected_from ?? parcel.expected_to)) ?? "",
    {
      id: "expected",
      header: t.parcels.columnEta,
      // Delivered: when it arrived; otherwise the expected window.
      cell: (info) => {
        const parcel = info.row.original;
        return parcel.delivered ? (
          <Timed text={t.parcels.deliveredAgo({ relative: timeMark(parcel.delivered_at) })} />
        ) : (
          formatExpected(parcel)
        );
      },
    },
  ),
  column.accessor("updated_at", {
    id: "updated_at",
    header: t.parcels.columnUpdated,
    cell: (info) => <Time at={info.getValue()} />,
  }),
];

/** The columns the server sorts by (`sort` of `GET /api/v1/parcels`). */
export const PARCEL_SORT_COLUMNS = [
  "name",
  "status",
  "lookup",
  "carrier",
  "expected",
  "updated_at",
] as const;

export const PARCEL_DEFAULT_SORT: SortingState = [{ id: "updated_at", desc: true }];
/** Delivered parcels: the latest delivery first. */
export const PARCEL_DELIVERED_SORT: SortingState = [{ id: "expected", desc: true }];

/**
 * The parcel list: rows the server searched, filtered, sorted and paged. The Show filter is owned
 * by the page, so it survives the table being re-rendered with another data set (archived parcels
 * included or not).
 */
export function ParcelTable(props: {
  readonly parcels: Parcel[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly onMore: () => void;
  readonly filter: ParcelFilter;
  readonly onFilterChange: (filter: ParcelFilter) => void;
  readonly carrier: string;
  readonly carriers: readonly string[];
  readonly onCarrierChange: (carrier: string) => void;
  readonly sorting: SortingState;
  readonly onSortingChange: (next: SortingState) => void;
  readonly search: TableSearch;
}): ReactNode {
  const { filter, onFilterChange: setFilter, carrier } = props;
  const nameOf = useProviderNames();
  const controls = (
    <>
      <Segmented
        legend={t.parcels.show}
        name="parcel-filter"
        options={PARCEL_FILTERS.map((value) => ({
          value,
          label: FILTER_LABELS[value],
        }))}
        value={filter}
        onChange={setFilter}
      />
      <label>
        <span className="visually-hidden">{t.parcels.carrier}</span>
        <select
          value={carrier}
          onChange={(e) => {
            props.onCarrierChange(e.target.value);
          }}
        >
          <option value="">{t.parcels.allCarriers}</option>
          {props.carriers.map((id) => (
            <option key={id} value={id}>
              {nameOf(id)}
            </option>
          ))}
        </select>
      </label>
    </>
  );

  return (
    <DataTable
      caption={t.parcels.title}
      columns={COLUMNS}
      data={props.parcels}
      hasMore={props.hasMore}
      loadingMore={props.loadingMore}
      onMore={props.onMore}
      searchLabel={t.parcels.searchParcels}
      extraControls={controls}
      sorting={props.sorting}
      onSortingChange={props.onSortingChange}
      search={props.search}
      emptyText={filter === "active" ? t.parcels.noneOnTheWay : t.parcels.none}
      rowClassName={(parcel) => (parcel.lookup.state === "not_found" ? "row-warning" : undefined)}
    />
  );
}
