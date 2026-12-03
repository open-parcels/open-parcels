import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { SESSION_KEY } from "../auth/session";
import { errorMessage } from "../components/ui";
import { t } from "../i18n";
import { showToast } from "../toasts/store";
import { ApiError } from "./fetcher";

/** Every failed read and change shows a toast, wherever on the page its own notice is. */
function toastError(error: unknown): void {
  const text = errorMessage(error);
  showToast({
    subject: { kind: "app", id: text },
    title: t.shell.toasts.problem,
    text,
    error: true,
  });
}

/**
 * The web UI's query client. A 401 anywhere, from a read or from a change, means the session ended:
 * the session is asked again, which shows the sign-in page.
 */
export function createQueryClient(): QueryClient {
  const signedOut = (error: unknown): boolean => error instanceof ApiError && error.status === 401;
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        const scope: unknown = query.queryKey[0];
        if (signedOut(error) && scope !== SESSION_KEY[0]) {
          void client.invalidateQueries({ queryKey: SESSION_KEY });
        }
        // Something that is gone (a deleted parcel's page) is no failure.
        const gone = error instanceof ApiError && error.status === 404;
        if (!signedOut(error) && !gone) toastError(error);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error) => {
        if (signedOut(error)) {
          void client.invalidateQueries({ queryKey: SESSION_KEY });
        } else {
          toastError(error);
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
      },
    },
  });
  return client;
}
