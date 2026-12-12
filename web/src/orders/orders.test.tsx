import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Order } from "../api/types";
import { carrier, mockApi, parcelDetail, renderApp, SIGNED_IN } from "../test/helpers";
import { ORDER_DISPLAY_KEY } from "./OrdersPage";
import { formatTotal } from "./parts";
import { archiveExplanation } from "./sections";

const ORDER_ID = "00000000-0000-4000-8000-0000000000f1";
const PARCEL_ID = "00000000-0000-4000-8000-0000000000a1";

/** A made-up order; every value is invented. */
function order(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    shop: "demo_shop",
    order_number: "DEMO-1001",
    label: null,
    display_name: "Demo shop DEMO-1001",
    placed_at: "2026-11-15T10:00:00.000Z",
    status: "partly_delivered",
    digital: false,
    archived: false,
    archived_at: null,
    archive_mode: "automatic",
    parcel_count: 2,
    delivered_count: 1,
    total: { amount: 39.9, currency: "EUR", partial: false },
    return_until: null,
    url: null,
    returns: [],
    items: [
      {
        title: "Desk lamp",
        image_url: "api/v1/images/abc",
        url: null,
        quantity: 1,
        price: 29.9,
        currency: "EUR",
        parcel_id: PARCEL_ID,
      },
      {
        title: "Gift voucher",
        image_url: null,
        url: null,
        quantity: 1,
        price: 10,
        currency: "EUR",
        parcel_id: null,
      },
    ],
    parcels: [
      {
        id: PARCEL_ID,
        carrier: "demo",
        tracking_number: "DEMO0000000002",
        direction: "receiving",
        label: "Lamp parcel",
        display_name: "Lamp parcel",
        status: "in_transit",
        delivered: false,
        delivered_at: null,
        expected_from: null,
        expected_to: null,
        expected_days: null,
        archived_at: null,
        location: {
          latitude: 52.5,
          longitude: 13.4,
          source: "event",
          precision: "exact",
          name: "Sorting centre",
          address: null,
          at: null,
          home_km: null,
        },
        url: null,
      },
    ],
    created_at: "2026-11-15T10:00:00.000Z",
    updated_at: "2026-11-18T10:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("orders page", () => {
  it("shows orders as cards with status, pictures and parcels, and switches views", async () => {
    localStorage.setItem(ORDER_DISPLAY_KEY, "cards");
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({
        body: [carrier("demo_shop", "Demo shop"), carrier("demo", "Demo courier")],
      }),
      "GET /api/v1/orders": (request) => ({
        body:
          request.query.get("view") === "archived"
            ? [order({ archived: true, label: "Old things", display_name: "Old things" })]
            : [order()],
      }),
    });
    const user = userEvent.setup();
    renderApp("/orders");
    // Shop keys and carrier ids are shown by their provider's display name.
    // Named like its table row: the first item, then how many more.
    const card = await screen.findByRole("region", { name: /^Desk lamp/ });
    expect(within(card).getByText(/Demo courier · DEMO0000000002/)).toBeInTheDocument();
    expect(within(card).getByText("Partly delivered")).toBeInTheDocument();
    expect(within(card).getByText("Demo shop · DEMO-1001")).toBeInTheDocument();
    expect(within(card).getByText("Lamp parcel")).toBeInTheDocument();
    expect(within(card).getByText("Sorting centre")).toBeInTheDocument();
    // The order's picture, drawn by the server from its items' pictures, goes through the web
    // UI's base address (Home Assistant ingress).
    expect(card.querySelector("img.entity-picture")?.getAttribute("src")).toMatch(
      new RegExp(`api/v1/orders/${ORDER_ID}/picture$`),
    );
    expect(screen.getByText(/at least one parcel has not arrived/)).toBeInTheDocument();

    await user.click(screen.getByLabelText("Archived"));
    expect(await screen.findByRole("region", { name: "Old things" })).toBeInTheDocument();
    expect(screen.getByText(/you archived yourself/)).toBeInTheDocument();
    // "All" is a tab too, not only an address (OP-153).
    await user.click(screen.getByLabelText("All"));
    expect(
      await screen.findByText(/Every order, open, delivered and archived/),
    ).toBeInTheDocument();
    expect(
      calls.filter((call) => call.path === "/api/v1/orders").map((c) => c.query.get("view")),
    ).toEqual(["open", "archived", "all"]);
  });

  it("loads further pages of orders from the server on request", async () => {
    localStorage.setItem(ORDER_DISPLAY_KEY, "cards");
    const page = (offset: number, count: number): Order[] =>
      Array.from({ length: count }, (_, n) =>
        order({
          id: `00000000-0000-4000-8000-${String(offset + n).padStart(12, "0")}`,
          shop: `shop_${String(offset + n)}`,
          display_name: `shop_${String(offset + n)} DEMO-1001`,
          parcels: [],
          items: [],
        }),
      );
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/orders": (request) => {
        const offset = Number(request.query.get("offset"));
        return { body: page(offset, offset === 0 ? 200 : 3) };
      },
    });
    const user = userEvent.setup();
    renderApp("/orders");
    // The page's count and the toolbar's, as in the table.
    expect(await screen.findAllByText("200+")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("region", { name: "shop_202 DEMO-1001" })).toBeInTheDocument();
    expect(screen.getAllByText("203")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(
      calls.filter((call) => call.path === "/api/v1/orders").map((c) => c.query.get("offset")),
    ).toEqual(["0", "200"]);
    // A full page is 200 cards, rendered twice: 5 s ran out under the gate's parallel load
    // (2026-12-12, 5.2 s), so this test alone gets more time.
  }, 15_000);

  it("renames, archives and deletes an order on its page", async () => {
    let current = order();
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/orders": () => ({ body: [] }),
      [`GET /api/v1/orders/${ORDER_ID}`]: () => ({ body: current }),
      [`PATCH /api/v1/orders/${ORDER_ID}`]: (request) => {
        const body = request.body as { label?: string | null; archived?: boolean | null };
        current = order({
          ...(body.label === undefined
            ? {}
            : { label: body.label, display_name: body.label ?? current.display_name }),
          ...(body.archived === true
            ? { archived: true, archive_mode: "archived", archived_at: "2026-11-18T12:00:00.000Z" }
            : {}),
        });
        return { body: current };
      },
      [`DELETE /api/v1/orders/${ORDER_ID}`]: () => ({ status: 204 }),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);

    expect(await screen.findByRole("heading", { name: "Demo shop DEMO-1001" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Lamp parcel/ })).toHaveAttribute(
      "href",
      `/parcels/${PARCEL_ID}`,
    );

    await user.click(screen.getByRole("button", { name: "Rename" }));
    await user.type(screen.getByLabelText("Label"), "Kitchen{Enter}");
    expect(await screen.findByRole("heading", { name: "Kitchen" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Archive$/ }));
    expect(await screen.findByText(/You archived this order/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Delete/ }));
    expect(await screen.findByRole("heading", { name: "Orders" })).toBeInTheDocument();
    const writes = calls.filter((call) => call.method !== "GET").map((c) => [c.method, c.body]);
    expect(writes).toEqual([
      ["PATCH", { label: "Kitchen" }],
      ["PATCH", { archived: true }],
      ["DELETE", null],
    ]);
  });

  it("links a parcel to its order", async () => {
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      [`GET /api/v1/parcels/${PARCEL_ID}`]: () => ({
        body: parcelDetail({
          id: PARCEL_ID,
          orders: [{ id: ORDER_ID, shop: "demo_shop", order_number: "DEMO-1001", items: [] }],
        }),
      }),
    });
    renderApp(`/parcels/${PARCEL_ID}`);
    expect(await screen.findByRole("link", { name: "demo_shop DEMO-1001" })).toHaveAttribute(
      "href",
      `/orders/${ORDER_ID}`,
    );
  });
});

describe("archive explanation", () => {
  it("says why an order is or is not archived", () => {
    expect(archiveExplanation(order())).toBe(
      "Archived automatically once all its parcels are archived. Delivered parcels are archived after the retention period.",
    );
    expect(archiveExplanation(order({ archived: true }))).toBe(
      "Archived automatically: all its parcels are archived.",
    );
    expect(archiveExplanation(order({ archive_mode: "kept" }))).toMatch(/You restored/);
  });
});

describe("an order total", () => {
  it("says 'from' when some lines carry no price (OP-042)", () => {
    expect(formatTotal({ amount: 5, currency: "EUR", partial: true })).toMatch(/^from /);
    expect(formatTotal({ amount: 5, currency: "EUR", partial: false })).not.toMatch(/^from /);
  });
});
