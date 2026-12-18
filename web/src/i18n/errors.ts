import type { ErrorParams } from "../api/fetcher";
import type { ErrorCode } from "../api/types";
import { t } from ".";
import type { Values } from "./catalog";

type Text = string | ((values: never) => string);
type Texts = Readonly<Record<string, Text | undefined>>;

// Checked here: every code the server may send has a text.
const BY_CODE: Readonly<Record<ErrorCode, Text>> = t.errors.byCode;
const REASONS: Readonly<Record<string, Texts | undefined>> = t.errors.reasons;

/**
 * The text for an error the server named by code, with what it sent along: a more exact text for a
 * known `reason` or `resource`, and a carrier's or validator's own words in parentheses.
 */
export function errorText(code: string, params: ErrorParams): string | null {
  const reason = String(params["reason"] ?? params["resource"] ?? "");
  const text = REASONS[code]?.[reason] ?? (BY_CODE as Texts)[code];
  if (text === undefined) return null;
  const failure = (t.admin.backupErrors as Readonly<Record<string, string | undefined>>)[
    String(params["error"] ?? "")
  ];
  const values: Values = { ...EMPTY, failure: failure ?? t.admin.backupErrors.failed, ...params };
  const written = typeof text === "string" ? text : (text as (values: Values) => string)(values);
  const detail = params["detail"];
  return detail === undefined || detail === "" ? written : `${written} (${String(detail)})`;
}

/** Values a text may use that an error leaves out when it has nothing to say for them. */
const EMPTY: Values = {
  scope: "",
  provider: "",
  fields: "",
  key: "",
  min: "",
  phrase: "",
  seconds: "",
};
