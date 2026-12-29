import type { ReactNode } from "react";
import type { PostApiV1Lookups200, PostApiV1Lookups200AnswersItem } from "../api/generated";
import type { ParcelStatus } from "../api/types";
import { t } from "../i18n";
import { useProviderNames } from "../components/CarrierLogo";
import { STATUS_LABELS } from "../lib/format";
import { StatusBadge } from "./badges";

type Answer = PostApiV1Lookups200AnswersItem;

/** What the preview shows of a provider's own snapshot, which the API passes on unchecked. */
interface Found {
  readonly status: ParcelStatus;
  readonly rawStatus: string | null;
  readonly items: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isStatus = (value: unknown): value is ParcelStatus =>
  typeof value === "string" && Object.hasOwn(STATUS_LABELS, value);

function readFound(answer: Answer): Found | null {
  if (answer.outcome !== "found") return null;
  const snapshot = answer.snapshots?.find((one) => isRecord(one) && one["empty"] !== true);
  if (!isRecord(snapshot)) return null;
  const items = Array.isArray(snapshot["items"]) ? (snapshot["items"] as unknown[]) : [];
  return {
    status: isStatus(snapshot["status"]) ? snapshot["status"] : "unknown",
    rawStatus: typeof snapshot["rawStatus"] === "string" ? snapshot["rawStatus"] : null,
    items: items.flatMap((item) =>
      isRecord(item) && typeof item["title"] === "string" ? [item["title"]] : [],
    ),
  };
}

function quietText(answer: Answer): string {
  switch (answer.outcome) {
    case "waiting":
      return t.parcels.lookupPaused;
    case "failed":
      return t.parcels.lookupFailed;
    case "not_asked":
    case "no_connection":
      return t.parcels.lookupNotAsked;
    // `found` without a snapshot that can be read says as little as an empty answer.
    case "found":
    case "empty":
    case "not_found":
      return t.parcels.lookupNoNews;
  }
}

/** What each service said about a number before it is tracked; those that found it come first. */
export function LookupPreview({ result }: { readonly result: PostApiV1Lookups200 }): ReactNode {
  const providerName = useProviderNames();
  const rows = result.answers
    .map((answer) => ({ answer, found: readFound(answer) }))
    .sort((a, b) => Number(b.found !== null) - Number(a.found !== null));
  const count = rows.filter((row) => row.found !== null).length;
  const summary =
    rows.length === 0
      ? t.parcels.lookupNoTaker
      : count === 0
        ? t.parcels.lookupNothing
        : t.parcels.lookupFound({ count });
  return (
    <div role="status" className="stack">
      <p>{summary}</p>
      <ul>
        {rows.map(({ answer, found }) => (
          <li key={answer.provider}>
            {providerName(answer.provider)}:{" "}
            {found === null ? (
              <span className="muted">{quietText(answer)}</span>
            ) : (
              <>
                <StatusBadge status={found.status} /> {found.rawStatus}
                {found.items.length === 0 ? null : (
                  <div className="muted">
                    {t.parcels.lookupItems({ items: found.items.join(", ") })}
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
