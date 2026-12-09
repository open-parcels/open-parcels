import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Order } from "../api/types";
import { carrier, mockApi, renderApp, SIGNED_IN } from "../test/helpers";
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
    label: null,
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
  sessionStorage.clear();
});

describe("an order's page", () => {
  it("shows two columns with the facts box, and no layout switch", async () => {
    serve(order());
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Demo shop DEMO-2002", level: 1 });
    expect(document.querySelector(".order-columns")).not.toBeNull();
    expect(screen.queryByRole("group", { name: "Layout" })).not.toBeInTheDocument();
    const facts = document.querySelector<HTMLElement>(".order-facts-box");
    if (facts === null) throw new Error("no facts box");
    expect(within(facts).getByText("Fri, Jan 15, 2027")).toBeInTheDocument();
    // No return started: the page shows no returns section.
    expect(screen.queryByRole("heading", { name: "Returns" })).not.toBeInTheDocument();
  });

  it("shows the title and each item once", async () => {
    serve(order());
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Demo shop DEMO-2002", level: 1 });
    // Before: the shop and number stood above a title that said the same.
    expect(screen.getAllByText(/DEMO-2002/)).toHaveLength(1);
    // The item once: the parcel named after it goes by its tracking number, never "In Travel kettle".
    expect(screen.getAllByText("Travel kettle")).toHaveLength(1);
    const parcel = document.querySelector<HTMLElement>(".parcel-card");
    if (parcel === null) throw new Error("no parcel card");
    expect(within(parcel).getByText("DEMO0000000011")).toHaveClass("parcel-card-title");
    expect(screen.queryByText(/^In /)).not.toBeInTheDocument();
    // Archive and Delete sit in the header.
    const header = document.querySelector<HTMLElement>(".order-head-compact");
    if (header === null) throw new Error("no header");
    const actions = within(header);
    expect(actions.getByRole("button", { name: /Archive$/ })).toBeInTheDocument();
    expect(actions.getByRole("button", { name: /Delete/ })).toBeInTheDocument();
  });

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
    expect(headers).toEqual(["Order", "Status", "Parcels", "Total", "Return by", "Placed"]);
    const [, row] = within(table).getAllByRole("row");
    if (row === undefined) throw new Error("no order row");
    const [name, status, parcels, total, deadline, placed] = within(row).getAllByRole("cell");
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
    // The shop link sits in the name cell, so a phone's scrolling table never hides it.
    if (name === undefined) throw new Error("no name cell");
    expect(within(name).getByRole("link", { name: "Open at Demo shop" })).toHaveAttribute(
      "href",
      SHOP_PAGE,
    );
    expect(deadline?.querySelector(".cell-date")).not.toBeNull();
    expect(placed?.querySelector(".cell-date")).not.toBeNull();
    // The whole name is the tooltip of the (on a phone clamped) name.
    expect(name.querySelector(".cell-name")).toHaveAttribute("title", "Travel kettle");
    expect(screen.getByLabelText("Table")).toBeChecked();
    // Icons only: each name is the tooltip and the radio's accessible name.
    const displays = screen.getByRole("group", { name: "View as" });
    for (const label of ["Table", "Cards"]) {
      const option = within(displays).getByTitle(label);
      expect(option.querySelector("svg")).not.toBeNull();
      expect(within(option).getByText(label)).toHaveClass("visually-hidden");
    }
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

  it("searches on the server from the same box in both views, keeping the search", async () => {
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
    await screen.findByRole("region", { name: /^Travel kettle/ });
    expect(screen.getByRole("searchbox", { name: "Search orders" })).toHaveValue("kettle");
    expect(searches().filter((q) => q !== "kettle" && q !== null)).toEqual([]);

    await user.clear(screen.getByRole("searchbox", { name: "Search orders" }));
    await user.type(screen.getByRole("searchbox", { name: "Search orders" }), "lid");
    await waitFor(() => {
      expect(searches()).toContain("lid");
    });
  });

  it("links each card to the order at the shop when the shop gave its address", async () => {
    serve(order({ url: SHOP_PAGE }));
    const user = userEvent.setup();
    renderApp("/orders");
    await screen.findByRole("table", { name: "Orders" });
    await user.click(screen.getByLabelText("Cards"));
    const card = await screen.findByRole("region", { name: /^Travel kettle/ });
    const link = within(card).getByRole("link", { name: "Open at Demo shop" });
    expect(link).toHaveAttribute("href", SHOP_PAGE);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("title", "Open at Demo shop");
  });

  it("shows no shop link on a card without the shop's address", async () => {
    serve(order());
    const user = userEvent.setup();
    renderApp("/orders");
    await screen.findByRole("table", { name: "Orders" });
    await user.click(screen.getByLabelText("Cards"));
    const card = await screen.findByRole("region", { name: /^Travel kettle/ });
    expect(within(card).queryByRole("link", { name: /Open at/ })).not.toBeInTheDocument();
  });

  it("switches to cards and remembers it", async () => {
    serve(order());
    const user = userEvent.setup();
    const first = renderApp("/orders");
    await screen.findByRole("table", { name: "Orders" });
    await user.click(screen.getByLabelText("Cards"));
    expect(await screen.findByRole("region", { name: /^Travel kettle/ })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(localStorage.getItem(ORDER_DISPLAY_KEY)).toBe("cards");
    first.unmount();

    renderApp("/orders");
    expect(await screen.findByRole("region", { name: /^Travel kettle/ })).toBeInTheDocument();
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
    expect(await screen.findByRole("region", { name: /^Travel kettle/ })).toBeInTheDocument();
    expect(read).toHaveBeenCalledWith(ORDER_DISPLAY_KEY);
    expect(write).toHaveBeenCalledWith(ORDER_DISPLAY_KEY, "cards");
  });

  it("heads a card like its table row, under the table's own toolbar", async () => {
    serve(order({ items: [KETTLE, { ...KETTLE, title: "Spare lid", parcel_id: null }] }));
    const user = userEvent.setup();
    renderApp("/orders");
    await screen.findByRole("table", { name: "Orders" });
    await user.click(screen.getByLabelText("Cards"));
    const card = await screen.findByRole("region", { name: /^Travel kettle/ });
    expect(card).toHaveTextContent("Travel kettle +1");
    expect(card).toHaveTextContent("Demo shop · DEMO-2002");
    // Same toolbar as the table: search and count in one panel inside .data-table.
    const toolbar = document.querySelector(".data-table > .table-toolbar");
    expect(toolbar?.querySelector(".count")).toHaveTextContent("1");
    expect(within(toolbar as HTMLElement).getByRole("searchbox")).toBeInTheDocument();
  });
});

describe("a parcel card beside the items", () => {
  it("goes by its tracking number when it has no label of its own", async () => {
    // Named after several items, shortened, or after another order's item (shipped together).
    serve(order({ parcels: [orderParcel({ display_name: "Shaver head, Travel ket..." })] }));
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Demo shop DEMO-2002", level: 1 });
    expect(screen.getByText("DEMO0000000011")).toHaveClass("parcel-card-title");
    expect(screen.queryByText(/Shaver head/)).not.toBeInTheDocument();
  });

  it("keeps the owner's label, with the tracking number under it", async () => {
    serve(
      order({ parcels: [orderParcel({ label: "Gift for Sam", display_name: "Gift for Sam" })] }),
    );
    renderApp(`/orders/${ORDER_ID}`);
    expect(await screen.findByText("Gift for Sam")).toHaveClass("parcel-card-title");
    expect(screen.getByText(/DEMO0000000011/)).toBeInTheDocument();
  });
});

describe("an item's picture", () => {
  it("shows a placeholder until it loads", async () => {
    serve(order({ items: [{ ...KETTLE, image_url: "api/v1/images/kettle.jpg" }] }));
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Demo shop DEMO-2002", level: 1 });
    const picture = document.querySelector<HTMLImageElement>(".items img");
    if (picture === null) throw new Error("no item picture");
    expect(picture).toHaveClass("picture-loading");
    fireEvent.load(picture);
    expect(picture).not.toHaveClass("picture-loading");
  });
});

describe("the table or cards choice", () => {
  it("is part of the address, ahead of the browser's choice", async () => {
    localStorage.setItem(ORDER_DISPLAY_KEY, "table");
    serve(order());
    const user = userEvent.setup();
    renderApp("/orders?display=cards");
    expect(await screen.findByRole("region", { name: /^Travel kettle/ })).toBeInTheDocument();
    expect(screen.getByLabelText("Cards")).toBeChecked();
    await user.click(screen.getByLabelText("Table"));
    await screen.findByRole("table", { name: "Orders" });
    // The address says so: the order's back link returns to it.
    await user.click(screen.getByRole("link", { name: /Travel kettle/ }));
    const back = await screen.findByRole("link", { name: "All orders" });
    expect(back.getAttribute("href")).toContain("display=table");
    expect(localStorage.getItem(ORDER_DISPLAY_KEY)).toBe("table");
  });
});

describe("the back link", () => {
  it("returns to the list with its view, sort and search", async () => {
    serve(order());
    const user = userEvent.setup();
    renderApp("/orders?view=all&q=kettle");
    await screen.findByRole("table", { name: "Orders" });
    await user.click(screen.getByRole("link", { name: /Travel kettle/ }));
    const back = await screen.findByRole("link", { name: "All orders" });
    expect(back).toHaveAttribute("href", "/orders?view=all&q=kettle");
    await user.click(back);
    expect(await screen.findByRole("searchbox", { name: "Search orders" })).toHaveValue("kettle");
    expect(screen.getByLabelText("All")).toBeChecked();
  });
});
