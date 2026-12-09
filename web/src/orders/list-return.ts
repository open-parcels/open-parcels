/**
 * The orders list's address as last seen (`?view=all&q=kettle&sort=-total`), so an order's
 * "All orders" link returns to the list as it was. Kept for this tab (session storage), and for
 * this page alone when the browser refuses storage.
 */
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, type MouseEvent } from "react";

const KEY = "open-parcels.orders-list-search";

let remembered = "";

function read(): string {
  try {
    return window.sessionStorage.getItem(KEY) ?? remembered;
  } catch {
    return remembered;
  }
}

/** Remembers the list's search string while it is shown (called by the orders list). */
export function useRememberOrdersList(): void {
  // Only the list's own address: leaving it, the list still renders once with the next page's.
  const search = useRouterState({
    select: (state) =>
      /\/orders\/?$/.test(state.location.pathname) ? state.location.searchStr : null,
  });
  useEffect(() => {
    if (search === null) return;
    remembered = search;
    try {
      window.sessionStorage.setItem(KEY, search);
    } catch {
      // Storage blocked: the module copy serves until the page is reloaded.
    }
  }, [search]);
}

/** The back link's address and click handler: the list with its view, sort and search. */
export function useOrdersListLink(): {
  readonly href: string;
  readonly onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
} {
  const router = useRouter();
  const href = `${router.buildLocation({ to: "/orders" }).href}${read()}`;
  return {
    href,
    onClick: (event) => {
      // A new tab or window opens the address itself.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      router.history.push(href);
    },
  };
}
