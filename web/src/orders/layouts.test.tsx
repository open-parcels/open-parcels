import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Order } from "../api/types";
import { carrier, mockApi, renderApp, SIGNED_IN } from "../test/helpers";
import { ORDER_LAYOUT_KEY } from "./OrderDetailPage";
import { ORDER_DISPLAY_KEY } from "./OrdersPage";

const ORDER_ID = "00000000-0000-4000-8000-0000000000f2";
const PARCEL_ID = "00000000-0000-4000-8000-0000000000b1";
const OTHER_PARCEL_ID = "00000000-0000-4000-8000-0000000000b2";
const SHOP_PAGE = "https://shop.example/orders/DEMO-2002";

type OrderParcel = Order["parcels"][number];

/** A made-up parcel of an order; every value is invented. */
function orderParcel(overrides: Partial<OrderParcel> = {}): OrderParcel {
  return {
    id: PARCEL_ID,
    carrier: "demo",
    tracking_number: "DEMO0000000011",
    direction: "receiving",
    // Named after its item, as parcels are by default.
    display_name: "Travel kettle",
    status: "delivered",
    delivered: true,
    delivered_at: "2026-11-20T10:00:00.000Z",
    expected_from: null,
    expected_to: null,
    expected_days: null,
    archived_at: null,
    location: null,
    url: null,
    ...overrides,
  };
}

const KETTLE: Order["items"][number] = {
  title: "Travel kettle",
  image_url: null,
  url: null,
  quantity: 1,
  price: 8.1,
  currency: "EUR",
  parcel_id: PARCEL_ID,
};

/** A made-up order of one item in one parcel; every value is invented. */
function order(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    shop: "demo_shop",
    order_number: "DEMO-2002",
    label: null,
    display_name: "Demo shop DEMO-2002",
    placed_at: "2026-11-15T10:00:00.000Z",
    status: "delivered",
    digital: false,
    archived: false,
    archived_at: null,
    archive_mode: "automatic",
    parcel_count: 1,
    delivered_count: 1,
    total: { amount: 8.1, currency: "EUR", partial: false },
    return_until: "2027-01-15",
    url: null,
    returns: [],
    items: [KETTLE],
    parcels: [orderParcel()],
    created_at: "2026-11-15T10:00:00.000Z",
    updated_at: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}

function serve(current: Order) {
  return mockApi({
    "GET /api/v1/session": () => ({ body: SIGNED_IN }),
    "GET /api/v1/carriers": () => ({
      body: [carrier("demo_shop", "Demo shop"), carrier("demo", "Demo courier")],
    }),
    "GET /api/v1/orders": () => ({ body: [current] }),
    [`GET /api/v1/orders/${ORDER_ID}`]: () => ({ body: current }),
  });
}

afterEach(() => {
  localStorage.clear();
});

describe("an order's page", () => {
  it("offers three layouts, two columns first, and remembers the choice", async () => {
    serve(order());
    const user = userEvent.setup();
    const first = renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Demo shop DEMO-2002" });
    const layouts = screen.getByRole("group", { name: "Layout" });
    expect(within(layouts).getByLabelText("Two columns")).toBeChecked();
    // Icons only: each name is the tooltip and the radio's accessible name.
    for (const name of ["Two columns", "One column", "Cards"]) {
      const option = within(layouts).getByTitle(name);
      expect(option.querySelector("svg")).not.toBeNull();
      expect(within(option).getByText(name)).toHaveClass("visually-hidden");
    }
    expect(document.querySelector(".order-columns")).not.toBeNull();

    await user.click(within(layouts).getByLabelText("One column"));
    expect(document.querySelector(".order-facts-line")).not.toBeNull();
    expect(screen.getByText("Return by Fri, Jan 15, 2027")).toBeInTheDocument();
    await user.click(within(layouts).getByLabelText("Cards"));
    // The card layout titles the order by its number, under "Shop · Order".
    expect(screen.getByRole("heading", { name: "DEMO-2002", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Demo shop · Order")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Details" })).toBeInTheDocument();
    expect(screen.getByText("No return started")).toBeInTheDocument();
    expect(localStorage.getItem(ORDER_LAYOUT_KEY)).toBe("cards");

    first.unmount();
    renderApp(`/orders/${ORDER_ID}`);
    expect(await screen.findByRole("heading", { name: "DEMO-2002", level: 1 })).toBeInTheDocument();
    expect(screen.getByLabelText("Cards")).toBeChecked();
  });

  it("falls back to two columns for a layout it does not know", async () => {
    localStorage.setItem(ORDER_LAYOUT_KEY, "carousel");
    serve(order());
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Demo shop DEMO-2002" });
    expect(screen.getByLabelText("Two columns")).toBeChecked();
  });

  it.each(["columns", "single", "cards"])(
    "shows the title and each item once (%s)",
    async (layout) => {
      localStorage.setItem(ORDER_LAYOUT_KEY, layout);
      serve(order());
      renderApp(`/orders/${ORDER_ID}`);
      const title = layout === "cards" ? "DEMO-2002" : "Demo shop DEMO-2002";
      await screen.findByRole("heading", { name: title, level: 1 });
      // Before: the shop and number stood above a title that said the same.
      expect(screen.getAllByText(/DEMO-2002/)).toHaveLength(1);
      // The item, and the parcel named after it: never "In Travel kettle" under the item.
      expect(screen.getAllByText("Travel kettle")).toHaveLength(2);
      expect(screen.queryByText(/^In /)).not.toBeInTheDocument();
      // Archive and Delete sit in the header.
      const header = document.querySelector<HTMLElement>(".order-head-compact");
      if (header === null) throw new Error("no header");
      const actions = within(header);
      expect(actions.getByRole("button", { name: /Archive$/ })).toBeInTheDocument();
      expect(actions.getByRole("button", { name: /Delete/ })).toBeInTheDocument();
    },
  );

  it("names the carrying parcel by tracking number when the order has several", async () => {
    serve(
      order({
        parcel_count: 2,
        items: [
          KETTLE,
          {
            title: "Kettle descaler",
            image_url: null,
            url: null,
            quantity: 1,
            price: null,
            currency: null,
            parcel_id: OTHER_PARCEL_ID,
          },
        ],
        parcels: [
          orderParcel(),
          orderParcel({
            id: OTHER_PARCEL_ID,
            tracking_number: "DEMO0000000012",
            display_name: "Kettle descaler",
          }),
        ],
      }),
    );
    renderApp(`/orders/${ORDER_ID}`);
    expect(await screen.findByText("In parcel DEMO0000000011")).toBeInTheDocument();
    expect(screen.getByText("In parcel DEMO0000000012")).toBeInTheDocument();
  });

  it("names an unlabelled parcel by its tracking number once", async () => {
    serve(order({ parcels: [orderParcel({ display_name: "DEMO0000000011" })] }));
    renderApp(`/orders/${ORDER_ID}`);
    const link = await screen.findByRole("link", { name: /DEMO0000000011/ });
    expect(within(link).getAllByText(/DEMO0000000011/)).toHaveLength(1);
    expect(link).toHaveTextContent("Demo courier");
  });

  it("links to the order on the shop's site when the shop gave its address", async () => {
    serve(order({ url: SHOP_PAGE }));
    const first = renderApp(`/orders/${ORDER_ID}`);
    const link = await screen.findByRole("link", { name: "Open at Demo shop" });
    expect(link).toHaveAttribute("href", SHOP_PAGE);
    expect(link).toHaveAttribute("target", "_blank");
    first.unmount();

    // Only web addresses are links; nothing shows without one.
    serve(order({ url: "javascript:alert(1)" }));
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Demo shop DEMO-2002" });
    expect(screen.queryByRole("link", { name: /Open at/ })).not.toBeInTheDocument();
  });
});

describe("the orders table", () => {
  it("is the default, with the item first and the order's columns", async () => {
    serve(
      order({
        url: SHOP_PAGE,
        items: [
          KETTLE,
          { ...KETTLE, title: "Spare lid", parcel_id: null },
          { ...KETTLE, title: "Cup", parcel_id: null },
        ],
      }),
    );
    renderApp("/orders");
    const table = await screen.findByRole("table", { name: "Orders" });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(headers).toEqual([
      "Order",
      "Status",
      "Parcels",
      "Total",
      "Return by",
      "Placed",
      "Shop page",
    ]);
    const [, row] = within(table).getAllByRole("row");
    if (row === undefined) throw new Error("no order row");
    const [name, status, parcels, total, deadline] = within(row).getAllByRole("cell");
    expect(name).toHaveTextContent("Travel kettle +2");
    expect(name).toHaveTextContent("Demo shop · DEMO-2002");
    expect(within(row).getByRole("link", { name: /Travel kettle/ })).toHaveAttribute(
      "href",
      `/orders/${ORDER_ID}`,
    );
    expect(status).toHaveTextContent("Delivered");
    expect(parcels).toHaveTextContent("1/1");
    expect(total).toHaveTextContent("€8.10");
    expect(deadline).toHaveTextContent("Fri, Jan 15, 2027");
    expect(within(row).getByRole("link", { name: "Open at Demo shop" })).toHaveAttribute(
      "href",
      SHOP_PAGE,
    );
    expect(screen.getByLabelText("Table")).toBeChecked();
  });

  it("sorts on the server by the column clicked", async () => {
    const calls = serve(order());
    const user = userEvent.setup();
    renderApp("/orders?view=all");
    await screen.findByRole("table", { name: "Orders" });
    const sorts = (): (string | null)[][] =>
      calls
        .filter((call) => call.path === "/api/v1/orders")
        .map((call) => [call.query.get("view"), call.query.get("sort")]);
    await user.click(screen.getByRole("button", { name: "Total" }));
    await waitFor(() => {
      expect(sorts()).toHaveLength(2);
    });
    await user.click(screen.getByRole("button", { name: "Total" }));
    await waitFor(() => {
      expect(sorts()).toEqual([
        ["all", "-placed"],
        ["all", "total"],
        ["all", "-total"],
      ]);
    });
    expect(screen.getByRole("columnheader", { name: "Total" })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    // Parcels and the shop link are not sortable.
    expect(screen.queryByRole("button", { name: "Parcels" })).not.toBeInTheDocument();
  });

  it("searches on the server from the table's box, and the cards show the whole view", async () => {
    const calls = serve(order());
    const user = userEvent.setup();
    renderApp("/orders?view=all");
    await screen.findByRole("table", { name: "Orders" });
    await user.type(screen.getByRole("searchbox", { name: "Search orders" }), "kettle");
    const searches = (): (string | null)[] =>
      calls.filter((call) => call.path === "/api/v1/orders").map((call) => call.query.get("q"));
    await waitFor(() => {
      expect(searches()).toContain("kettle");
    });
    await user.click(screen.getByLabelText("Cards"));
    await screen.findByRole("region", { name: "Demo shop" });
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("switches to cards and remembers it", async () => {
    serve(order());
    const user = userEvent.setup();
    const first = renderApp("/orders");
    await screen.findByRole("table", { name: "Orders" });
    await user.click(screen.getByLabelText("Cards"));
    expect(await screen.findByRole("region", { name: "Demo shop" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(localStorage.getItem(ORDER_DISPLAY_KEY)).toBe("cards");
    first.unmount();

    renderApp("/orders");
    expect(await screen.findByRole("region", { name: "Demo shop" })).toBeInTheDocument();
    expect(screen.getByLabelText("Cards")).toBeChecked();
  });

  it("still works where the browser refuses storage", async () => {
    // Only the orders' keys refuse: the rest of the app reads its own settings as usual.
    const storage = Object.getPrototypeOf(localStorage) as Storage;
    const realGet = localStorage.getItem.bind(localStorage);
    const realSet = localStorage.setItem.bind(localStorage);
    const refuse = (key: string): void => {
      if (key === ORDER_DISPLAY_KEY) throw new DOMException("blocked", "SecurityError");
    };
    const read = vi.spyOn(storage, "getItem").mockImplementation((key) => {
      refuse(key);
      return realGet(key);
    });
    const write = vi.spyOn(storage, "setItem").mockImplementation((key, value) => {
      refuse(key);
      realSet(key, value);
    });
    serve(order());
    const user = userEvent.setup();
    renderApp("/orders");
    await screen.findByRole("table", { name: "Orders" });
    await user.click(screen.getByLabelText("Cards"));
    expect(await screen.findByRole("region", { name: "Demo shop" })).toBeInTheDocument();
    expect(read).toHaveBeenCalledWith(ORDER_DISPLAY_KEY);
    expect(write).toHaveBeenCalledWith(ORDER_DISPLAY_KEY, "cards");
  });
});
