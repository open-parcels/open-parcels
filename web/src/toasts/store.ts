import { chime } from "./chime";
import type { News } from "./news";
import { soundsOn } from "./sounds";

export interface Toast extends News {
  readonly key: number;
}

/** More would cover the page, after a phone wakes up and hears of hours at once for example. */
const MAX_TOASTS = 4;

let toasts: readonly Toast[] = [];
let nextKey = 0;
const listeners = new Set<() => void>();

function set(next: readonly Toast[]): void {
  toasts = next;
  for (const listener of listeners) listener();
}

export function showToast(news: News): void {
  const others = toasts.filter(
    ({ subject }) => subject.kind !== news.subject.kind || subject.id !== news.subject.id,
  );
  nextKey += 1;
  set([...others, { ...news, key: nextKey }].slice(-MAX_TOASTS));
  // A browser that refuses sound still shows the toast.
  if (soundsOn()) chime(news.error === true).catch(() => undefined);
}

export function dismissToast(key: number): void {
  set(toasts.filter((toast) => toast.key !== key));
}

export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const currentToasts = (): readonly Toast[] => toasts;
