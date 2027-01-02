import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  deleteApiV1ProvidersKindId,
  getApiV1ProvidersAvailable,
  getApiV1ProvidersInstalled,
  patchApiV1ProvidersKindId,
  postApiV1ProvidersCheck,
  postApiV1ProvidersInstall,
  postApiV1ProvidersKindIdRollback,
  postApiV1ProvidersUpload,
  putApiV1ProvidersSwitches,
  type GetApiV1ProvidersAvailableSource,
  type PostApiV1ProvidersCheckBody,
  type PostApiV1ProvidersInstallBody,
} from "./generated";
import { ApiError } from "./fetcher";
import type { InstallKind } from "./types";

/** The Providers page's queries: installed and available items, checking and installing. */

const installKeys = {
  installed: ["installs", "installed"] as const,
  available: (source: string) => ["installs", "available", source] as const,
};

export function useInstalledItems() {
  return useQuery({
    queryKey: installKeys.installed,
    queryFn: ({ signal }) => getApiV1ProvidersInstalled({ signal }),
  });
}

export function useAvailableItems(source: GetApiV1ProvidersAvailableSource, enabled: boolean) {
  return useQuery({
    queryKey: installKeys.available(source),
    queryFn: ({ signal }) => getApiV1ProvidersAvailable({ source }, { signal }),
    enabled,
  });
}

/**
 * A changed install also changes the themes the Settings page offers, the carriers "Add
 * connection" lists and the notification services (AU-2-3).
 */
async function invalidate(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: ["installs"] }),
    client.invalidateQueries({ queryKey: ["themes"] }),
    client.invalidateQueries({ queryKey: ["carriers"] }),
    client.invalidateQueries({ queryKey: ["consumers"] }),
    client.invalidateQueries({ queryKey: ["consumers-available"] }),
  ]);
}

export function useRefreshAvailable() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (source: GetApiV1ProvidersAvailableSource) =>
      getApiV1ProvidersAvailable({ source, refresh: "true" }),
    onSuccess: (data, source) => {
      client.setQueryData(installKeys.available(source), data);
    },
  });
}

export function useCheckRepository() {
  return useMutation({
    mutationFn: (body: PostApiV1ProvidersCheckBody) => postApiV1ProvidersCheck(body),
  });
}

export function useInstallItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PostApiV1ProvidersInstallBody) => postApiV1ProvidersInstall(body),
    onSuccess: () => invalidate(client),
  });
}

/** The file's bytes as base64, for the JSON body. */
async function base64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function useUploadItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, replace }: { readonly file: File; readonly replace?: boolean }) =>
      postApiV1ProvidersUpload({
        file: await base64(file),
        ...(replace === undefined ? {} : { replace }),
      }),
    onSuccess: () => invalidate(client),
  });
}

export function useRollbackItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { kind: InstallKind; id: string }) =>
      postApiV1ProvidersKindIdRollback(input.kind, input.id),
    onSuccess: () => invalidate(client),
  });
}

export function useSetAutoUpdate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { kind: InstallKind; id: string; on: boolean }) =>
      patchApiV1ProvidersKindId(input.kind, input.id, { auto_update: input.on }),
    onSuccess: () => invalidate(client),
  });
}

/** Switches providers on or off; the connections that stop or go on are read again, too. */
export function useSwitchProviders() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { ids: string[]; on: boolean }) => putApiV1ProvidersSwitches(input),
    onSuccess: () =>
      Promise.all([invalidate(client), client.invalidateQueries({ queryKey: ["connections"] })]),
  });
}

export function useUninstallItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { kind: InstallKind; id: string }) =>
      deleteApiV1ProvidersKindId(input.kind, input.id),
    onSuccess: () => invalidate(client),
  });
}

/**
 * Whether an install was refused because the same id is installed from another source: then the
 * owner may confirm replacing it (AU-1-40).
 */
export function refusedForOtherSource(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.code === "install_refused" &&
    error.params["reason"] === "other_source"
  );
}
