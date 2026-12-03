import type { Parcel } from "../api/types";
import { t } from "../i18n";
import { formatExpected, STATUS_LABELS } from "../lib/format";

/** What a toast says, and the page it opens. A newer toast about the same thing replaces it. */
export interface News {
  readonly subject: {
    readonly kind: "parcel" | "order" | "connection" | "status" | "app";
    readonly id: string;
  };
  readonly title: string;
  readonly text: string;
  /** Something went wrong: shown in red, with a lower sound. */
  readonly error?: boolean;
}

type Changes = Readonly<Record<string, { readonly new?: unknown } | undefined>>;

interface Payload {
  readonly id?: unknown;
  readonly display_name?: unknown;
  readonly order_number?: unknown;
  readonly status?: unknown;
  readonly parcel?: Parcel;
  readonly return?: {
    readonly order_id: string;
    readonly order_number: string;
    readonly status: string;
  };
  readonly changes?: Changes;
  readonly connection?: { readonly id: string; readonly label: string; readonly kind?: string };
  readonly state?: unknown;
  readonly new_state?: unknown;
  readonly state_reason?: unknown;
  readonly carrier_message?: unknown;
  readonly ok?: unknown;
  readonly job?: {
    readonly id: string;
    readonly state: string;
    readonly reason: string | null;
  };
  readonly checks?: Readonly<Record<string, string>>;
}

const labelOf = (
  labels: Readonly<Record<string, string | undefined>>,
  value: unknown,
): string | undefined =>
  typeof value === "string" && Object.hasOwn(labels, value) ? labels[value] : undefined;

/** The most telling change of a parcel, in words. */
function parcelText(parcel: Parcel, changes: Changes): string {
  const stops = changes["stops_away"]?.new;
  if (typeof stops === "number") {
    return stops === 0 ? t.parcels.nextStop : t.parcels.stopsAway({ stops });
  }
  const status = STATUS_LABELS[parcel.status];
  if (changes["status"] !== undefined || changes["raw_status"] !== undefined) {
    return parcel.raw_status ?? status;
  }
  const scan = changes["scan"]?.new;
  if (typeof scan === "string") return scan;
  if (changes["expected_from"] !== undefined || changes["expected_to"] !== undefined) {
    return t.parcels.expected({ when: formatExpected(parcel) });
  }
  return t.shell.toasts.updated;
}

function parcelNews(type: string, payload: Payload): News | null {
  const { parcel, changes } = payload;
  if (parcel === undefined) return null;
  const subject = { kind: "parcel", id: parcel.id } as const;
  if (type !== "parcel.updated") {
    return { subject, title: t.shell.toasts.newParcel, text: parcel.display_name };
  }
  return { subject, title: parcel.display_name, text: parcelText(parcel, changes ?? {}) };
}

function orderNews(type: string, payload: Payload): News | null {
  if (typeof payload.id !== "string") return null;
  const name = [payload.display_name, payload.order_number].find(
    (value): value is string => typeof value === "string",
  );
  const subject = { kind: "order", id: payload.id } as const;
  if (type === "order.created") {
    return { subject, title: t.shell.toasts.newOrder, text: name ?? "" };
  }
  // Without `changes` someone renamed or archived it here: no news.
  if (payload.changes === undefined) return null;
  const text =
    payload.changes["status"] === undefined
      ? undefined
      : labelOf(t.orders.status, payload.changes["status"].new);
  return { subject, title: name ?? "", text: text ?? t.shell.toasts.updated };
}

function returnNews(payload: Payload): News | null {
  if (payload.return === undefined) return null;
  const { order_id: id, order_number: number, status } = payload.return;
  return {
    subject: { kind: "order", id },
    title: t.shell.toasts.returnOf({ order: number }),
    text: labelOf(t.returns.status, status) ?? t.shell.toasts.updated,
  };
}

/**
 * A run that failed, or an inbox (which has no runs) that did. A run that found nothing, or had
 * nothing to do, succeeded.
 */
function connectionNews(type: string, payload: Payload): News | null {
  const { connection, carrier_message: said } = payload;
  if (connection === undefined) return null;
  const state = type === "connection.run_finished" ? payload.state : payload.new_state;
  const failed =
    payload.ok === false ||
    (type === "connection.state_changed" && (state === "error" || state === "needs_sign_in"));
  if (!failed) return null;
  const reason = labelOf(t.connections.stateReasons, payload.state_reason);
  const message =
    typeof said === "string" ? t.connections.carrierMessage({ message: said }) : undefined;
  const text = [reason, message].filter((part) => part !== undefined).join(" ");
  return {
    subject: { kind: "connection", id: connection.id },
    title: t.shell.toasts.failed({ name: connection.label }),
    text: text === "" ? t.common.somethingWentWrong : text,
    error: true,
  };
}

function jobNews({ job, connection }: Payload): News | null {
  if (job?.state !== "failed") return null;
  return {
    subject: { kind: "connection", id: connection?.id ?? job.id },
    title: t.shell.toasts.failed({ name: connection?.label ?? t.jobs.actions }),
    text: labelOf(t.jobs.reasons, job.reason) ?? t.common.somethingWentWrong,
    error: true,
  };
}

function backupNews(payload: Payload): News | null {
  if (payload.ok !== false) return null;
  return {
    subject: { kind: "status", id: "backup" },
    title: t.shell.toasts.failed({ name: t.admin.status.checks.backups }),
    text: t.shell.toasts.seeStatus,
    error: true,
  };
}

/** The server's own parts; connections, inboxes and backups have their own toasts. */
const SERVER_CHECKS = ["database", "scheduler", "event_stream", "consumers"] as const;

function healthNews({ checks = {} }: Payload): News | null {
  const bad = SERVER_CHECKS.filter((name) => (checks[name] ?? "ok") !== "ok");
  if (bad.length === 0) return null;
  return {
    subject: { kind: "status", id: "health" },
    title: t.admin.status.states.degraded,
    text: bad.map((name) => t.admin.status.checks[name]).join(", "),
    error: true,
  };
}

/** The toast a live event makes, if any. `parcel.updated` covers every kind of parcel news. */
export function newsOf(type: string, data: string): News | null {
  let payload: Payload | null;
  try {
    payload = JSON.parse(data) as Payload | null;
  } catch {
    return null;
  }
  if (payload === null) return null;
  switch (type) {
    case "parcel.registered":
    case "parcel.sending_registered":
    case "parcel.updated":
      return parcelNews(type, payload);
    case "order.created":
    case "order.updated":
      return orderNews(type, payload);
    case "return.created":
    case "return.updated":
      return returnNews(payload);
    case "connection.run_finished":
    case "connection.state_changed":
      return connectionNews(type, payload);
    case "job.finished":
      return jobNews(payload);
    case "backup.finished":
      return backupNews(payload);
    case "health.changed":
      return healthNews(payload);
    default:
      return null;
  }
}
