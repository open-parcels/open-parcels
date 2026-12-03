import { findCarrier, loadRules } from "open-parcels-rules";
import type { DropOffOption, Return } from "../domain/return.js";
import type { Language } from "../i18n/language.js";
import { text } from "../i18n/text.js";

/** One drop-off option in words: the shop's description, else its kind and carrier. */
export function dropOffText(language: Language, option: DropOffOption): string {
  const name =
    option.carrier === null
      ? null
      : (findCarrier(loadRules(), option.carrier)?.name ?? option.carrier);
  const carrier = name === null ? "" : ` (${name})`;
  return option.description ?? `${text(language, `calendar.kinds.${option.kind}`)}${carrier}`;
}

/** The cost in words, or null when it is not known. */
export function costText(language: Language, cost: Return["cost"]): string | null {
  if (cost === null) return null;
  if (cost.free) return text(language, "calendar.free");
  if (cost.amount === null) return text(language, "calendar.costsMoney");
  const amount = cost.amount.toLocaleString(language, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return text(language, "calendar.costs", {
    amount: cost.currency === null ? amount : `${amount} ${cost.currency}`,
  });
}
