import { timeMark } from "../lib/time-mark";
import { t } from "../i18n";

/** A consumer's last delivery, on its card and on the Status page; shown with `Timed`. */
export function lastDelivery(consumer: {
  readonly last_ok_at: string | null;
  readonly last_error: string | null;
}): string {
  if (consumer.last_error !== null) return t.consumers.lastError({ message: consumer.last_error });
  return consumer.last_ok_at === null
    ? t.consumers.never
    : t.consumers.lastOk({ when: timeMark(consumer.last_ok_at) });
}
