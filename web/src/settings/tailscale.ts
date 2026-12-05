import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteApiV1TailscaleSettings,
  getApiV1Tailscale,
  patchApiV1Tailscale,
  postApiV1TailscaleSignIn,
  postApiV1TailscaleSignOut,
  type GetApiV1Tailscale200,
  type GetApiV1Tailscale200Settings,
  type PatchApiV1TailscaleBody,
} from "../api/generated";

export type TailscaleView = GetApiV1Tailscale200;
export type TailscaleSettings = GetApiV1Tailscale200Settings;
export type TailscaleChange = PatchApiV1TailscaleBody;

/** Under "settings": the live event `settings.updated` (changed `tailscale`) refreshes it. */
const tailscaleKey = ["settings", "tailscale"] as const;

export function useTailscale() {
  return useQuery({
    queryKey: tailscaleKey,
    queryFn: ({ signal }) => getApiV1Tailscale({ signal }),
  });
}

function useViewMutation<T>(call: (input: T) => Promise<TailscaleView>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: (view) => {
      client.setQueryData(tailscaleKey, view);
    },
  });
}

export const useSaveTailscale = () =>
  useViewMutation((change: TailscaleChange) => patchApiV1Tailscale(change));
export const useResetTailscale = () => useViewMutation(() => deleteApiV1TailscaleSettings());
export const useTailscaleSignOut = () => useViewMutation(() => postApiV1TailscaleSignOut());

export function useTailscaleSignIn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (authKey: string | null) => postApiV1TailscaleSignIn({ auth_key: authKey }),
    onSettled: () => client.invalidateQueries({ queryKey: tailscaleKey }),
  });
}

/** A list setting as one entry per line, and back (empty lines dropped). */
export const listText = (values: readonly string[]): string => values.join("\n");
/** Options split at line ends only (a value may hold a comma); routes at commas too. */
export const textList = (text: string, commas = false): string[] =>
  text
    .split(commas ? /[\n,]+/ : /\n+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");

/**
 * Only the fields that differ from what applies now, so a value the user did not touch keeps
 * following its TS_* default.
 */
export function changedFields(
  current: TailscaleSettings,
  form: TailscaleSettings,
): TailscaleChange {
  const change: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(form)) {
    const before: unknown = current[key as keyof TailscaleSettings];
    if (JSON.stringify(before) !== JSON.stringify(value)) change[key] = value;
  }
  return change;
}
