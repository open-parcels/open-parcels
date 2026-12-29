/**
 * TanStack Query hooks over the generated API functions. Query keys live here so live events and
 * mutations invalidate the same entries.
 */
import {
  hashKey,
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import {
  deleteApiV1OrdersId,
  deleteApiV1ParcelsId,
  deleteApiV1ConnectionsId,
  deleteApiV1ConsumersId,
  getApiV1Consumers,
  getApiV1ConsumersAvailable,
  patchApiV1ConsumersId,
  postApiV1Consumers,
  postApiV1ConsumersIdTest,
  type PatchApiV1ConsumersIdBody,
  type PostApiV1ConsumersBody,
  deleteApiV1LoginsId,
  deleteApiV1TokensId,
  getApiV1Calendar,
  getApiV1Carriers,
  getApiV1InboxForm,
  getApiV1Data,
  getApiV1Diagnostics,
  getApiV1Status,
  getApiV1Themes,
  getApiV1DataBackups,
  postApiV1DataBackups,
  getApiV1Orders,
  getApiV1OrdersId,
  getApiV1Returns,
  getApiV1Parcels,
  getApiV1ParcelsCounts,
  getApiV1ParcelsId,
  type GetApiV1ParcelsSort,
  getApiV1Connections,
  getApiV1Jobs,
  getApiV1ConnectionsIdData,
  getApiV1Logins,
  getApiV1Tokens,
  patchApiV1OrdersId,
  patchApiV1ParcelsId,
  patchApiV1ParcelsIdSourcesConnectionId,
  postApiV1ParcelsIdSourcesConnectionIdAsk,
  patchApiV1ConnectionsId,
  postApiV1DataClear,
  postApiV1Lookups,
  postApiV1Parcels,
  postApiV1Connections,
  postApiV1ConnectionsIdClear,
  postApiV1ConnectionsIdSync,
  postApiV1ConnectionsIdActionsAction,
  postApiV1JobsIdCancel,
  postApiV1JobsIdRestart,
  postApiV1JobsIdResume,
  postApiV1Tokens,
  putApiV1CarriersIdThemesTheme,
  type PatchApiV1OrdersIdBody,
  type PostApiV1DataClearBody,
  type PatchApiV1ParcelsIdBody,
  type PatchApiV1ConnectionsIdBody,
  type PostApiV1ParcelsBody,
  type PostApiV1ConnectionsBody,
  type PostApiV1TokensBody,
  getApiV1ConnectionsIdActions,
} from "./generated";
import type { OrderSort, OrderView, ParcelDetail, ReturnView } from "./types";

export const keys = {
  parcels: ["parcels"] as const,
  parcelList: (query: ParcelQuery) => ["parcels", "list", query] as const,
  activeParcels: ["parcels", "active"] as const,
  parcelCounts: ["parcels", "counts"] as const,
  parcel: (id: string) => ["parcels", "one", id] as const,
  orders: ["orders"] as const,
  orderList: (view: OrderView, sort: OrderSort, search: string) =>
    ["orders", "list", { view, sort, search }] as const,
  order: (id: string) => ["orders", "one", id] as const,
  returns: ["returns"] as const,
  returnList: (view: ReturnView) => ["returns", "list", { view }] as const,
  connections: ["connections"] as const,
  /** A connection's actions as the server offers them now (cooldowns, settings, state). */
  connectionActions: (id: string) => ["connection-actions", id] as const,
  allConnectionActions: ["connection-actions"] as const,
  consumers: ["consumers"] as const,
  availableConsumers: ["consumers-available"] as const,
  jobs: ["jobs"] as const,
  signInFlows: (connectionId: string | undefined) => ["sign-in-flows", connectionId] as const,
  carriers: ["carriers"] as const,
  themes: ["themes"] as const,
  inboxForm: ["inbox-form"] as const,
  tokens: ["tokens"] as const,
  logins: ["logins"] as const,
  calendar: (from: string, to: string) => ["calendar", from, to] as const,
  status: ["status"] as const,
  backups: ["backups"] as const,
  diagnostics: ["diagnostics"] as const,
  data: ["data"] as const,
};

/**
 * Every page of a paged list: the server says a full page may have more after it, so pages are
 * read until one comes back short. For lists a page needs whole, such as the map's parcels on the
 * way.
 */
export async function allPages<T>(
  limit: number,
  page: (offset: number) => Promise<readonly T[]>,
): Promise<T[]> {
  const all: T[] = [];
  for (let offset = 0; ; offset += limit) {
    const rows = await page(offset);
    all.push(...rows);
    if (rows.length < limit) return all;
  }
}

/** The server's largest page of parcels. */
const PARCEL_PAGE_MAX = 1000;
/** Parcels and orders come one server page per "Show more"; the server searches and sorts. */
const LIST_PAGE = 200;

/** What the parcel table asks the server for; the server filters, searches and sorts. */
export interface ParcelQuery {
  readonly archived: boolean;
  /** true: on the way, false: delivered, undefined: both. */
  readonly active: boolean | undefined;
  readonly carrier: string;
  readonly search: string;
  readonly sort: GetApiV1ParcelsSort;
}

/** The parcels of the table, one server page at a time: `fetchNextPage` loads the next one. */
export function useParcels(query: ParcelQuery) {
  return useInfiniteQuery({
    queryKey: keys.parcelList(query),
    queryFn: ({ signal, pageParam }) =>
      getApiV1Parcels(
        {
          limit: LIST_PAGE,
          offset: pageParam,
          sort: query.sort,
          ...(query.archived ? { include_archived: "true" } : {}),
          ...(query.active === undefined ? {} : { active: query.active ? "true" : "false" }),
          ...(query.carrier === "" ? {} : { carrier: query.carrier }),
          ...(query.search.trim() === "" ? {} : { q: query.search.trim() }),
        },
        { signal },
      ),
    initialPageParam: 0,
    // A full page may have more after it; a short one is the last.
    getNextPageParam: (last, _pages, offset) =>
      last.length < LIST_PAGE ? undefined : offset + LIST_PAGE,
    // Changing a filter, the search or the sort keeps showing the current rows until the new ones arrive.
    placeholderData: keepPreviousData,
  });
}

/** The parcels on the way (not delivered, not archived), for the map: a few hundred at most. */
export function useActiveParcels() {
  return useQuery({
    queryKey: keys.activeParcels,
    queryFn: ({ signal }) =>
      allPages(PARCEL_PAGE_MAX, (offset) =>
        getApiV1Parcels({ active: "true", limit: PARCEL_PAGE_MAX, offset }, { signal }),
      ),
  });
}

/** Parcels on the way, delivered and archived, per carrier and per connection. */
export function useParcelCounts() {
  return useQuery({
    queryKey: keys.parcelCounts,
    queryFn: ({ signal }) => getApiV1ParcelsCounts({ signal }),
  });
}

export function useParcel(id: string) {
  return useQuery({
    queryKey: keys.parcel(id),
    queryFn: ({ signal }) => getApiV1ParcelsId(id, { signal }),
  });
}

export function useCarriers() {
  return useQuery({
    queryKey: keys.carriers,
    queryFn: ({ signal }) => getApiV1Carriers({ signal }),
    staleTime: 5 * 60_000,
  });
}

/** Switches whether the theme menu offers a provider's carrier theme ("Enable theme"). */
export function useSetCarrierTheme() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { provider: string; theme: string; enabled: boolean }) =>
      putApiV1CarriersIdThemesTheme(input.provider, input.theme, { enabled: input.enabled }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.carriers }),
        client.invalidateQueries({ queryKey: keys.themes }),
      ]),
  });
}

/** An installed theme as the server lists it (`docs/themes.md`). */
export type ThemeView = Awaited<ReturnType<typeof getApiV1Themes>>[number];

/** The installed themes; they change only with a server update or an install. */
export function useThemes() {
  return useQuery({
    queryKey: keys.themes,
    queryFn: ({ signal }) => getApiV1Themes({ signal }),
    staleTime: Infinity,
  });
}

/** The inbox's forms; the server owns them like a provider's (translated, one source). */
export function useInboxForm() {
  return useQuery({
    queryKey: keys.inboxForm,
    queryFn: ({ signal }) => getApiV1InboxForm({ signal }),
    staleTime: 5 * 60_000,
  });
}

export function useConnections() {
  return useQuery({
    queryKey: keys.connections,
    queryFn: ({ signal }) => getApiV1Connections({ signal }),
  });
}

/** Tokens are used by other clients; their `token.used` live events refresh "last used". */
export function useTokens() {
  return useQuery({
    queryKey: keys.tokens,
    queryFn: ({ signal }) => getApiV1Tokens({ signal }),
    // Coming back to the tab re-reads them, in case the live event stream was away.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
}

/** The calendar's entries in a range; nothing is asked before the range is known (OP-153). */
export function useCalendar(range: { readonly from: string; readonly to: string } | null) {
  const from = range?.from ?? "";
  const to = range?.to ?? "";
  return useQuery({
    queryKey: keys.calendar(from, to),
    queryFn: ({ signal }) => getApiV1Calendar({ from, to }, { signal }),
    enabled: range !== null,
  });
}

/**
 * Every connection, inbox, the scheduler, the live event stream and backups. Live events about
 * connections, backups and the server's health (`health.changed`) refresh it.
 */
export function useStatus() {
  return useQuery({
    queryKey: keys.status,
    queryFn: ({ signal }) => getApiV1Status({ signal }),
  });
}

export function useDiagnostics() {
  return useQuery({
    queryKey: keys.diagnostics,
    queryFn: ({ signal }) => getApiV1Diagnostics({ signal }),
  });
}

/**
 * Everything that shows parcels: the lists and details, and the calendar, which must not stay
 * stale after an edit while the live stream is offline.
 */
export async function invalidateParcelViews(
  client: QueryClient,
  except?: readonly unknown[],
): Promise<void> {
  const skipped = except === undefined ? null : hashKey(except);
  await Promise.all([
    client.invalidateQueries({
      queryKey: keys.parcels,
      predicate: (query) => skipped === null || query.queryHash !== skipped,
    }),
    client.invalidateQueries({ queryKey: ["calendar"] }),
    // An order's status and archiving follow its parcels.
    client.invalidateQueries({ queryKey: keys.orders }),
  ]);
}

export function useAddParcel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PostApiV1ParcelsBody) => postApiV1Parcels(body),
    onSuccess: () => invalidateParcelViews(client),
  });
}

/** Asks the providers that take a number about it now; nothing is stored. Admins only. */
export function useLookup() {
  return useMutation({
    mutationFn: (trackingNumber: string) => postApiV1Lookups({ tracking_number: trackingNumber }),
  });
}

/** Ticks or unticks one tracking source of a parcel; the parcel comes back as it is now. */
export function useSetSourceIgnored(parcelId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { connectionId: string; ignored: boolean }) =>
      patchApiV1ParcelsIdSourcesConnectionId(parcelId, args.connectionId, {
        ignored: args.ignored,
      }),
    onSuccess: () => invalidateParcelViews(client),
  });
}

/** A source's "ask now": it asks about the parcel at once, skipping its waiting times. */
export function useAskSource(parcelId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { connectionId: string }) =>
      postApiV1ParcelsIdSourcesConnectionIdAsk(parcelId, args.connectionId),
    onSuccess: () => invalidateParcelViews(client),
  });
}

export function useUpdateParcel(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PatchApiV1ParcelsIdBody) => patchApiV1ParcelsId(id, body),
    // Edits show at once; a refused one reloads the parcel from the server. Restoring a snapshot
    // instead would also undo another edit that succeeded while this one was pending.
    onMutate: async (body) => {
      await client.cancelQueries({ queryKey: keys.parcel(id) });
      const previous = client.getQueryData<ParcelDetail>(keys.parcel(id));
      if (previous !== undefined) {
        client.setQueryData<ParcelDetail>(keys.parcel(id), {
          ...previous,
          ...(body.label === undefined
            ? {}
            : // Without a label the server names it (code or item names); the code until it answers.
              { label: body.label, display_name: body.label ?? previous.tracking_number }),
          ...(body.manual_status === undefined
            ? {}
            : {
                manual_status: body.manual_status,
                status: body.manual_status ?? previous.carrier_status,
              }),
        });
      }
    },
    onError: () => client.invalidateQueries({ queryKey: keys.parcel(id) }),
    onSuccess: (parcel) => {
      // The answer is the parcel without its page's timeline and learned arrival: keep those.
      client.setQueryData<ParcelDetail>(keys.parcel(id), (previous) =>
        previous === undefined ? undefined : { ...previous, ...parcel },
      );
      return invalidateParcelViews(client);
    },
  });
}

export function useDeleteParcel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteApiV1ParcelsId(id),
    onSuccess: async (_result, id) => {
      // The lists refresh, but never the deleted parcel's own detail: asking for it again while
      // its page is still open would only get a 404. It is dropped once nothing shows it.
      await client.cancelQueries({ queryKey: keys.parcel(id), exact: true });
      await invalidateParcelViews(client, keys.parcel(id));
    },
  });
}

/** The orders of a view, one server page at a time: `fetchNextPage` loads the next one. */
export function useOrders(view: OrderView, sort: OrderSort, search: string) {
  return useInfiniteQuery({
    queryKey: keys.orderList(view, sort, search),
    queryFn: ({ signal, pageParam }) =>
      getApiV1Orders(
        {
          view,
          sort,
          ...(search === "" ? {} : { q: search }),
          limit: LIST_PAGE,
          offset: pageParam,
        },
        { signal },
      ),
    initialPageParam: 0,
    // A full page may have more after it; a short one is the last.
    getNextPageParam: (last, _pages, offset) =>
      last.length < LIST_PAGE ? undefined : offset + LIST_PAGE,
    placeholderData: keepPreviousData,
  });
}

/** The returns of a view, one server page at a time: `fetchNextPage` loads the next one. */
export function useReturns(view: ReturnView) {
  return useInfiniteQuery({
    queryKey: keys.returnList(view),
    queryFn: ({ signal, pageParam }) =>
      getApiV1Returns({ view, limit: LIST_PAGE, offset: pageParam }, { signal }),
    initialPageParam: 0,
    // A full page may have more after it; a short one is the last.
    getNextPageParam: (last, _pages, offset) =>
      last.length < LIST_PAGE ? undefined : offset + LIST_PAGE,
    placeholderData: keepPreviousData,
  });
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: keys.order(id),
    queryFn: ({ signal }) => getApiV1OrdersId(id, { signal }),
  });
}

export function useUpdateOrder(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PatchApiV1OrdersIdBody) => patchApiV1OrdersId(id, body),
    onSuccess: (order) => {
      client.setQueryData(keys.order(id), order);
      // Parcels show the order's name.
      return Promise.all([
        client.invalidateQueries({ queryKey: keys.orders }),
        client.invalidateQueries({ queryKey: keys.parcels }),
      ]);
    },
  });
}

export function useDeleteOrder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteApiV1OrdersId(id),
    onSuccess: async (_result, id) => {
      await client.cancelQueries({ queryKey: keys.order(id), exact: true });
      await Promise.all([
        client.invalidateQueries({
          queryKey: keys.orders,
          predicate: (query) => query.queryHash !== hashKey(keys.order(id)),
        }),
        client.invalidateQueries({ queryKey: keys.parcels }),
      ]);
    },
  });
}

/** Adding or deleting a connection can switch its provider's carrier theme on or off. */
async function invalidateConnectionsAndThemes(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: keys.connections }),
    client.invalidateQueries({ queryKey: keys.carriers }),
    client.invalidateQueries({ queryKey: keys.themes }),
  ]);
}

export function useAddConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PostApiV1ConnectionsBody) => postApiV1Connections(body),
    onSuccess: () => invalidateConnectionsAndThemes(client),
  });
}

export function useUpdateConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: PatchApiV1ConnectionsIdBody }) =>
      patchApiV1ConnectionsId(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.connections }),
  });
}

export function useDeleteConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteApiV1ConnectionsId(id),
    onSuccess: () => invalidateConnectionsAndThemes(client),
  });
}

/** What clearing a connection would remove, read right before asking the owner. */
export function connectionDataCounts(id: string) {
  return getApiV1ConnectionsIdData(id);
}

/** Removes everything a connection imported; parcels, orders and the calendar reload after. */
export function useClearConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => postApiV1ConnectionsIdClear(id),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.connections }),
        client.invalidateQueries({ queryKey: keys.parcels }),
        client.invalidateQueries({ queryKey: keys.orders }),
        client.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
    },
  });
}

/** Counts and sizes for the Data page (admin only). */
export function useDataSummary() {
  return useQuery({
    queryKey: keys.data,
    queryFn: ({ signal }) => getApiV1Data({ signal }),
  });
}

/** The backup schedule, the newest result and the backups kept (admin only). */
export function useBackups() {
  return useQuery({
    queryKey: keys.backups,
    queryFn: ({ signal }) => getApiV1DataBackups({ signal }),
  });
}

/** "Back up now"; the live event `backup.finished` refreshes the card and the status page too. */
export function useBackupNow() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => postApiV1DataBackups(),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.backups }),
        client.invalidateQueries({ queryKey: keys.status }),
      ]),
  });
}

/** One of the owner's clean-up actions; everything shown afterwards is read again. */
export function useClearData() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PostApiV1DataClearBody) => postApiV1DataClear(body),
    onSuccess: () => client.invalidateQueries(),
  });
}

export function useSyncConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => postApiV1ConnectionsIdSync(id),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.connections }),
  });
}

/** Every connection's jobs, newest first; the `job.*` live events keep them current. */
export function useJobs() {
  return useQuery({
    queryKey: keys.jobs,
    queryFn: ({ signal }) => getApiV1Jobs(undefined, { signal }),
  });
}

/**
 * A connection's actions with whether each may start now, from the server, which knows cooldowns
 * and whether a link can be built from this connection's settings (AU-2-21).
 */
export function useConnectionActions(connectionId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.connectionActions(connectionId),
    queryFn: () => getApiV1ConnectionsIdActions(connectionId),
    enabled,
  });
}

/** Starts an action: a task's new job, or a link's address. */
export function useStartAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { connectionId: string; action: string; input?: unknown }) =>
      postApiV1ConnectionsIdActionsAction(
        args.connectionId,
        args.action,
        args.input === undefined ? {} : { input: args.input },
      ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.jobs });
      await client.invalidateQueries({ queryKey: keys.allConnectionActions });
    },
  });
}

const JOB_CONTROLS = {
  cancel: postApiV1JobsIdCancel,
  resume: postApiV1JobsIdResume,
  restart: postApiV1JobsIdRestart,
} as const;

/** Cancel, resume or start over a job. */
export function useJobControl() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { id: string; control: keyof typeof JOB_CONTROLS }) =>
      JOB_CONTROLS[args.control](args.id),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.jobs }),
  });
}

export function useCreateToken() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PostApiV1TokensBody) => postApiV1Tokens(body),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.tokens }),
  });
}

export function useRevokeToken() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteApiV1TokensId(id),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.tokens }),
  });
}

/** Token logins; `token.used` live events refresh their "last used" like the tokens'. */
export function useLogins() {
  return useQuery({
    queryKey: keys.logins,
    queryFn: ({ signal }) => getApiV1Logins({ signal }),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}

export function useEndLogin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteApiV1LoginsId(id),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.logins }),
  });
}

/** Configured consumers (`docs/consumers.md`). */
export function useConsumers() {
  return useQuery({
    queryKey: keys.consumers,
    queryFn: ({ signal }) => getApiV1Consumers({ signal }),
  });
}

/** The consumers that can be added, with their forms. */
export function useAvailableConsumers() {
  return useQuery({
    queryKey: keys.availableConsumers,
    queryFn: ({ signal }) => getApiV1ConsumersAvailable({ signal }),
    staleTime: Infinity,
  });
}

/** Consumer changes also change the Status page's consumer lines. */
async function invalidateConsumers(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: keys.consumers }),
    client.invalidateQueries({ queryKey: keys.status }),
  ]);
}

export function useAddConsumer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PostApiV1ConsumersBody) => postApiV1Consumers(body),
    onSuccess: () => invalidateConsumers(client),
  });
}

export function useUpdateConsumer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: PatchApiV1ConsumersIdBody }) =>
      patchApiV1ConsumersId(id, body),
    onSuccess: () => invalidateConsumers(client),
  });
}

export function useDeleteConsumer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteApiV1ConsumersId(id),
    onSuccess: () => invalidateConsumers(client),
  });
}

/** "Send test notification": the outcome is shown next to the button. */
export function useTestConsumer() {
  return useMutation({ mutationFn: (id: string) => postApiV1ConsumersIdTest(id) });
}
