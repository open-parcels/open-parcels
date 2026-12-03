import { useSyncExternalStore, type ReactNode } from "react";
import { t } from "../i18n";
import { formatAge } from "../lib/format";
import { TIME_MARK } from "../lib/time-mark";

const TICK_MS = 30_000;

/** The current time in whole seconds: React wants the same answer while it renders. */
function currentSecond(): number {
  return Math.ceil(Date.now() / 1000) * 1000;
}

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    for (const each of listeners) each();
  }, TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

/** "5 minutes ago", kept true while the page is open; the exact time and its zone on hover. */
export function Time({ at }: { readonly at: string | null | undefined }): ReactNode {
  const now = useSyncExternalStore(subscribe, currentSecond);
  if (at === null || at === undefined) return t.common.never;
  const { text, exact } = formatAge(at, now);
  return (
    <time dateTime={at} title={exact}>
      {text}
    </time>
  );
}

/** A text whose `timeMark`s are `Time`s. */
export function Timed({ text }: { readonly text: string }): ReactNode {
  // Every second part is a time.
  return text
    .split(TIME_MARK)
    .map((part, index) => (index % 2 === 0 ? part : <Time key={index} at={part} />));
}
