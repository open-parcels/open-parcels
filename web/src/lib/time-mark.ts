import { t } from "../i18n";

/** Frames a time inside a text; no text of ours or of a carrier contains it. */
export const TIME_MARK = "\u0001";

/** A time for a translated text ("Placed {time}"), which is then shown with `Timed`. */
export function timeMark(at: string | null | undefined): string {
  return at === null || at === undefined ? t.common.never : `${TIME_MARK}${at}${TIME_MARK}`;
}
