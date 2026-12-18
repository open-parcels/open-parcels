import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from "@tanstack/react-router";
import { lazy, type ReactNode } from "react";
import { NotFoundPage } from "./layout/NotFoundPage";
import { Shell } from "./layout/Shell";
import { OrderDetailPage } from "./orders/OrderDetailPage";
import { OrdersPage } from "./orders/OrdersPage";
import { ParcelDetailPage } from "./parcels/ParcelDetailPage";
import { ParcelsPage } from "./parcels/ParcelsPage";
import { ReturnsPage } from "./returns/ReturnsPage";

// Leaflet and FullCalendar are large; load them only when their tab opens. The admin page
// shows a map preview and is rarely opened, so it stays out of the first load too.
const MapPage = lazy(() => import("./map/MapPage"));
const AdminPage = lazy(() => import("./admin/AdminPage"));
const IntegrationsPage = lazy(() => import("./connections/IntegrationsPage"));
const CalendarPage = lazy(() => import("./calendar/CalendarPage"));

const rootRoute = createRootRoute({ component: Shell, notFoundComponent: NotFoundPage });

const parcelRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/parcels/$parcelId",
  component: ParcelRoute,
});

function ParcelRoute(): ReactNode {
  // The route's own param type is circular here (the router type includes this component), so
  // read it as unknown and narrow.
  const params: unknown = parcelRoute.useParams();
  const parcelId =
    typeof params === "object" && params !== null && "parcelId" in params
      ? String(params.parcelId)
      : "";
  return <ParcelDetailPage parcelId={parcelId} />;
}

const orderRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders/$orderId",
  component: OrderRoute,
});

function OrderRoute(): ReactNode {
  // Read as unknown and narrowed, for the same circular-type reason as ParcelRoute.
  const params: unknown = orderRoute.useParams();
  const orderId =
    typeof params === "object" && params !== null && "orderId" in params
      ? String(params.orderId)
      : "";
  return <OrderDetailPage orderId={orderId} />;
}

/**
 * Former pages, now sections of a sections page. Kept on purpose, not for compatibility: links in
 * notifications, bookmarks and the README's screenshots still name these addresses.
 */
const MOVED = [
  { from: "/status", to: "/admin", hash: "status" },
  { from: "/settings", to: "/admin", hash: "settings" },
  { from: "/tokens", to: "/admin", hash: "tokens" },
  { from: "/connections", to: "/integrations", hash: "sources" },
  { from: "/consumers", to: "/integrations", hash: "notifications" },
  { from: "/providers", to: "/integrations", hash: "carrier-plugins" },
] as const;

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: ParcelsPage }),
  parcelRoute,
  orderRoute,
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/integrations",
    component: IntegrationsPage,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/map", component: MapPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/orders", component: OrdersPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/returns", component: ReturnsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/calendar", component: CalendarPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/admin", component: AdminPage }),
  ...MOVED.map(({ from, to, hash }) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: from,
      beforeLoad: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- how the router redirects
        throw redirect({ to, hash, replace: true });
      },
    }),
  ),
]);

/** `/`, or the Home Assistant ingress prefix the server wrote into `<base href>`. */
export function basePath(): string {
  const path = new URL(document.baseURI).pathname;
  return path.length > 1 ? path.replace(/\/$/, "") : "/";
}

export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    basepath: basePath(),
    defaultPreload: "intent",
    ...(history === undefined ? {} : { history }),
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
