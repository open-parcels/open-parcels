import { useCallback, useState } from "react";

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const stored = window.localStorage.getItem(key);
    return allowed.find((option) => option === stored) ?? fallback;
  } catch {
    // Storage blocked (private mode, site data off): the default it is.
    return fallback;
  }
}

/**
 * One of `allowed`, remembered by this browser under `key` (a layout or view, never data). An
 * unknown or unreadable value gives `fallback`; when storage is blocked, the choice lasts for this
 * page only.
 */
export function useStoredChoice<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): [T, (next: T) => void] {
  const [value, setValue] = useState(() => read(key, allowed, fallback));
  const choose = useCallback(
    (next: T) => {
      setValue(next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Storage blocked: the choice still applies until the page is left.
      }
    },
    [key],
  );
  return [value, choose];
}
