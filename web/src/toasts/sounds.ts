import { useSyncExternalStore } from "react";

/** Whether messages make a sound: the server's setting for everyone, and this browser's own. */
const KEY = "sounds";
const OFF = "off";

let serverAllows = true;
let own = readOwn();
const listeners = new Set<() => void>();

function readOwn(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== OFF;
  } catch {
    // Storage blocked (private mode, site data off): on, as without a choice.
    return true;
  }
}

/** What `OPENPARCELS_SOUNDS` says, once the session is known. */
export function setServerSounds(on: boolean): void {
  serverAllows = on;
}

export function setSounds(on: boolean): void {
  own = on;
  try {
    if (on) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, OFF);
  } catch {
    // Storage blocked: the choice still applies until the page is left.
  }
  for (const listener of listeners) listener();
}

export const soundsOn = (): boolean => serverAllows && own;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** This browser's choice, for its switch in the footer. */
export function useOwnSounds(): boolean {
  return useSyncExternalStore(subscribe, () => own);
}
