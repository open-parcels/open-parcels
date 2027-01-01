import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Connection, Parcel } from "../api/types";
import {
  mockApi,
  parcel,
  parcelDetail,
  renderApp,
  SIGNED_IN,
  type Recorded,
} from "../test/helpers";

const PARCELS = [
  parcel({ id: "00000000-0000-4000-8000-00000000000a", label: "Book", carrier: "dhl" }),
  parcel({
    id: "00000000-0000-4000-8000-00000000000b",
    tracking_number: "TEST0000000002",
    carrier: "dpd",
    status: "registered",
    lookup: {
      state: "not_found",
      since: "2026-11-10T10:00:00.000Z",
      checked_at: "2026-11-18T09:00:00.000Z",
    },
  }),
  parcel({
    id: "00000000-0000-4000-8000-00000000000c",
    tracking_number: "TEST0000000003",
    label: "Shoes",
    carrier: "hermes",
    status: "delivered",
    delivered: true,
  }),
];

/** The server's part, roughly: the Show filter, carrier, search and one page. */
function serve(all: readonly Parcel[]) {
  return (request: Recorded) => {
    const active = request.query.get("active");
    const carrier = request.query.get("carrier");
    const search = request.query.get("q")?.toLowerCase();
    const offset = Number(request.query.get("offset") ?? "0");
    const limit = Number(request.query.get("limit") ?? "500");
    const rows = all.filter(
      (one) =>
        (active === null || one.delivered === (active === "false")) &&
        (carrier === null || one.carrier === carrier) &&
        (search === undefined || one.display_name.toLowerCase().includes(search)),
    );
    return { body: rows.slice(offset, offset + limit) };
  };
}

const COUNTS = {
  active: 2,
  delivered: 1,
  archived: 0,
  carriers: ["dhl", "dpd", "hermes"].map((carrier) => ({ carrier, parcels: 1 })),
  connections: [],
};

function api() {
  return mockApi({
    "GET /api/v1/session": () => ({ body: SIGNED_IN }),
    "GET /api/v1/parcels": serve(PARCELS),
    "GET /api/v1/parcels/counts": () => ({ body: COUNTS }),
    "GET /api/v1/carriers": () => ({ body: [] }),
  });
}

describe("parcel list", () => {
  it("shows active parcels with status, carrier and lookup state", async () => {
    api();
    renderApp();
    const table = await screen.findByRole("table", { name: "Parcels" });
    expect(within(table).getByText("Book")).toBeInTheDocument();
    expect(within(table).getByText("Not found by carrier")).toBeInTheDocument();
    expect(within(table).getByText("dpd")).toBeInTheDocument();
    // Delivered parcels are hidden under the default "Active" filter.
    expect(within(table).queryByText("Shoes")).not.toBeInTheDocument();
  });

  it("asks the server to filter by delivered, carrier and search", async () => {
    const calls = api();
    const user = userEvent.setup();
    renderApp();
    const table = await screen.findByRole("table", { name: "Parcels" });
    const lastQuery = () => calls.filter((call) => call.path === "/api/v1/parcels").at(-1)?.query;

    await user.click(screen.getByLabelText("Delivered"));
    expect(await within(table).findByText("Shoes")).toBeInTheDocument();
    expect(within(table).queryByText("Book")).not.toBeInTheDocument();
    expect(lastQuery()?.get("active")).toBe("false");

    await user.click(screen.getByLabelText("All"));
    await user.selectOptions(screen.getByLabelText("Carrier"), "dhl");
    expect(await within(table).findByText("Book")).toBeInTheDocument();
    await waitFor(() => {
      expect(within(table).queryByText("Shoes")).not.toBeInTheDocument();
    });
    expect(lastQuery()?.get("carrier")).toBe("dhl");
    expect(lastQuery()?.has("active")).toBe(false);

    await user.selectOptions(screen.getByLabelText("Carrier"), "");
    await user.type(screen.getByLabelText("Search parcels"), "shoes");
    expect(await within(table).findByText("Shoes")).toBeInTheDocument();
    await waitFor(() => {
      expect(within(table).queryByText("Book")).not.toBeInTheDocument();
    });
    expect(lastQuery()?.get("q")).toBe("shoes");
  });

  it("sorts on the server by the clicked column", async () => {
    const calls = api();
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("table", { name: "Parcels" });
    expect(calls.find((call) => call.path === "/api/v1/parcels")?.query.get("sort")).toBe(
      "-updated_at",
    );
    await user.click(screen.getByRole("button", { name: "Carrier" }));
    await waitFor(() => {
      expect(
        calls
          .filter((call) => call.path === "/api/v1/parcels")
          .at(-1)
          ?.query.get("sort"),
      ).toBe("carrier");
    });
  });

  it("loads the list one server page at a time", async () => {
    const many = Array.from({ length: 450 }, (_, n) =>
      parcel({
        id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
        tracking_number: `TEST${String(n).padStart(10, "0")}`,
        label: `Scale ${String(n)}`,
      }),
    );
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/parcels": serve(many),
      "GET /api/v1/parcels/counts": () => ({ body: COUNTS }),
      "GET /api/v1/carriers": () => ({ body: [] }),
    });
    const user = userEvent.setup();
    renderApp();
    const table = await screen.findByRole("table", { name: "Parcels" });
    // A header row and the first page; the count says more follow.
    expect(within(table).getAllByRole("row")).toHaveLength(201);
    expect(screen.getAllByText("200+").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => {
      expect(within(table).getAllByRole("row")).toHaveLength(401);
    });
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => {
      expect(within(table).getAllByRole("row")).toHaveLength(451);
    });
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    const offsets = calls
      .filter((call) => call.path === "/api/v1/parcels")
      .map((call) => call.query.get("offset"));
    expect(offsets).toEqual(["0", "200", "400"]);
    // 450 table rows in jsdom took just over the 5 s default on the NAS's capped test container.
  }, 15_000);

  it("adds a parcel without a carrier to choose and sends the CSRF header", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/parcels": () => ({ body: [] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "POST /api/v1/parcels": () => ({ status: 201, body: PARCELS[0] }),
      "GET /api/v1/parcels/00000000-0000-4000-8000-00000000000a": () => ({
        body: parcelDetail(PARCELS[0]),
      }),
    });
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "Track a parcel" }));
    await user.type(screen.getByLabelText("Tracking number"), " TEST0000000009 ");
    // The server asks every provider that takes the number (decision record 0008).
    expect(within(screen.getByRole("dialog")).queryByRole("combobox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Track" }));

    expect(await screen.findByRole("heading", { name: "Book" })).toBeInTheDocument();
    const post = calls.find((call) => call.method === "POST" && call.path === "/api/v1/parcels");
    expect(post?.body).toEqual({ tracking_number: "TEST0000000009", label: null });
    expect(post?.headers.get("x-csrf-token")).toBe("csrf-test-value");
  });

  it("shows what services know about a number first, without adding it", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/parcels": () => ({ body: [] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "POST /api/v1/lookups": () => ({
        body: {
          tracking_number: "TEST0000000009",
          answers: [
            { provider: "slow", connection_id: "c1", outcome: "waiting" },
            {
              provider: "demo",
              connection_id: "c2",
              outcome: "found",
              snapshots: [
                { status: "in_transit", rawStatus: "Sorted in Berlin", items: [{ title: "Lamp" }] },
              ],
            },
          ],
        },
      }),
    });
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "Track a parcel" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Check first" })).toBeDisabled();
    await user.type(dialog.getByLabelText("Tracking number"), "TEST0000000009");
    await user.click(dialog.getByRole("button", { name: "Check first" }));

    expect(await dialog.findByText("Found by 1 service.")).toBeInTheDocument();
    const [first, second] = dialog.getAllByRole("listitem");
    expect(first).toHaveTextContent("Sorted in Berlin");
    expect(first).toHaveTextContent("Items: Lamp");
    expect(second).toHaveTextContent("Paused, not asked");
    expect(calls.some((call) => call.method === "POST" && call.path === "/api/v1/parcels")).toBe(
      false,
    );
    // Another number: the old answer goes.
    await user.type(dialog.getByLabelText("Tracking number"), "1");
    expect(dialog.queryByText("Found by 1 service.")).toBeNull();
  });
});

const ARCHIVED = parcel({
  id: "00000000-0000-4000-8000-0000000000a1",
  label: "Old lamp",
  archived_at: "2026-11-18T09:00:00.000Z",
});

describe("parcel list with archived parcels", () => {
  it("keeps the Show selection when archived parcels are included", async () => {
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/parcels": () => ({ body: [ARCHIVED] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
    });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("table", { name: "Parcels" });
    await user.click(screen.getByLabelText("All"));
    await user.click(screen.getByLabelText("Include archived"));
    const table = await screen.findByRole("table", { name: "Parcels" });
    expect(screen.getByLabelText("All")).toBeChecked();
    expect(within(table).getByText("Archived")).toBeInTheDocument();
  });
});

describe("an ended session and a deleted parcel", () => {
  const ID = "00000000-0000-4000-8000-0000000000b2";
  const SIGNED_OUT = {
    authenticated: false,
    method: null,
    role: null,
    scopes: [],
    csrf_token: null,
    reader_required: true,
    setup_required: false,
  };

  it("goes back to sign-in when a change is refused with 401", async () => {
    let signedIn = true;
    mockApi({
      "GET /api/v1/session": () => ({ body: signedIn ? SIGNED_IN : SIGNED_OUT }),
      [`GET /api/v1/parcels/${ID}`]: () => ({ body: parcelDetail({ id: ID }) }),
      [`PATCH /api/v1/parcels/${ID}`]: () => {
        signedIn = false;
        return { status: 401, body: { error: "unauthorized", message: "Sign in again." } };
      },
      "GET /api/v1/parcels": () => ({ body: [] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/parcels/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    expect(await screen.findByLabelText("Password")).toBeInTheDocument();
  });

  it("does not ask for a deleted parcel's detail again", async () => {
    let deleted = false;
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      [`GET /api/v1/parcels/${ID}`]: () =>
        deleted
          ? { status: 404, body: { error: "not_found", message: "Gone." } }
          : { body: parcelDetail({ id: ID }) },
      [`DELETE /api/v1/parcels/${ID}`]: () => {
        deleted = true;
        return { status: 204 };
      },
      "GET /api/v1/parcels": () => ({ body: [] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderApp(`/parcels/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    // Back on the list, whose read follows the invalidation a stale detail read would come with.
    await screen.findByRole("table");
    await waitFor(() => {
      expect(deleted).toBe(true);
      expect(calls.some((call) => call.method === "GET" && call.path === "/api/v1/parcels")).toBe(
        true,
      );
    });
    const detailReads = calls.filter(
      (call) => call.method === "GET" && call.path === `/api/v1/parcels/${ID}`,
    );
    expect(detailReads).toHaveLength(1);
  });
});

describe("parcel detail", () => {
  it("shows an archived parcel as archived, offers Unarchive and names its sources", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/parcels/00000000-0000-4000-8000-0000000000a1": () => ({
        body: {
          ...parcelDetail(ARCHIVED),
          connections: [
            {
              connection_id: "s1",
              provider: "dhl",
              label: "DHL account",
              kind: "account",
              role: "primary",
              read_by: null,
              last_seen_at: "2026-11-18T09:00:00.000Z",
              ignored: false,
              answer: null,
              answered_at: null,
              next_ask_at: null,
              lead: false,
            },
            {
              connection_id: "s2",
              provider: "dhl",
              label: "DHL tracking",
              kind: "tracking",
              role: "primary",
              read_by: null,
              last_seen_at: "2026-11-18T09:00:00.000Z",
              ignored: false,
              answer: "found",
              answered_at: "2026-11-18T09:00:00.000Z",
              next_ask_at: null,
              lead: true,
            },
          ],
        },
      }),
      "PATCH /api/v1/parcels/00000000-0000-4000-8000-0000000000a1": () => ({
        body: { ...ARCHIVED, archived_at: null },
      }),
      "GET /api/v1/parcels": () => ({ body: [] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
    });
    const user = userEvent.setup();
    renderApp("/parcels/00000000-0000-4000-8000-0000000000a1");
    await screen.findByRole("heading", { name: "Old lamp" });
    expect(screen.getByText("Archived")).toBeInTheDocument();
    // The sources are their own region, not part of "Items" (OP-157).
    const sources = screen.getByRole("region", { name: "Sources" });
    // Each named by its connection's own label, not only the provider's name.
    expect(within(sources).getByText("DHL account")).toBeInTheDocument();
    expect(within(sources).getByText("DHL tracking")).toBeInTheDocument();
    expect(within(sources).getByText(/found it/)).toBeInTheDocument();
    expect(within(sources).getByText("leads")).toBeInTheDocument();
    // Only a tracking source has a tick; an account reports what it lists.
    expect(within(sources).getAllByRole("checkbox")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Unarchive" }));
    expect(await screen.findByText("Restored from the archive.")).toBeInTheDocument();
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ archived: false });
  });
});

describe("parcel sources", () => {
  it("unticks a source so it is no longer asked about the parcel", async () => {
    const id = "00000000-0000-4000-8000-0000000000c1";
    const source = {
      connection_id: "c-lookup",
      provider: "lookup",
      label: "Lookup tracking",
      kind: "tracking" as const,
      role: "primary" as const,
      read_by: null,
      last_seen_at: "2026-11-18T09:00:00.000Z",
      ignored: false,
      answer: "empty" as const,
      answered_at: "2026-11-18T09:00:00.000Z",
      next_ask_at: "2026-11-18T12:00:00.000Z",
      lead: false,
    };
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/settings": () => ({ body: { home: null } }),
      [`GET /api/v1/parcels/${id}`]: () => ({
        body: parcelDetail({ id, connections: [source] }),
      }),
      [`PATCH /api/v1/parcels/${id}/sources/c-lookup`]: () => ({
        body: parcel({ id, connections: [{ ...source, ignored: true }] }),
      }),
      "GET /api/v1/parcels": () => ({ body: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/parcels/${id}`);
    const sources = await screen.findByRole("region", { name: "Sources" });
    expect(within(sources).getByText(/knows it, nothing to say yet/)).toBeInTheDocument();
    await user.click(
      within(sources).getByRole("checkbox", { name: "Ask Lookup tracking about this parcel" }),
    );
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.path).toBe(`/api/v1/parcels/${id}/sources/c-lookup`);
    expect(patch?.body).toEqual({ ignored: true });
  });

  it("says why a source that never answered stays silent (#29)", async () => {
    const id = "00000000-0000-4000-8000-0000000000c4";
    const source = {
      connection_id: "c-dpd",
      provider: "dpd",
      label: "DPD tracking",
      kind: "tracking" as const,
      role: "primary" as const,
      read_by: null,
      last_seen_at: "2026-11-18T09:00:00.000Z",
      ignored: false,
      answer: null,
      answered_at: null,
      next_ask_at: null,
      lead: false,
    };
    const connection: Connection = {
      id: "c-dpd",
      provider: "dpd",
      kind: "tracking",
      label: "DPD tracking",
      config: {},
      has_secret: false,
      state: "idle",
      state_reason: "provider_idle",
      carrier_message: "Public tracking off: nothing to look up.",
      next_run_at: null,
      last_run_at: null,
      last_ok_at: null,
    };
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/connections": () => ({ body: [connection] }),
      "GET /api/v1/settings": () => ({ body: { home: null } }),
      [`GET /api/v1/parcels/${id}`]: () => ({ body: parcelDetail({ id, connections: [source] }) }),
      "GET /api/v1/parcels": () => ({ body: [] }),
    });
    renderApp(`/parcels/${id}`);
    const sources = await screen.findByRole("region", { name: "Sources" });
    expect(await within(sources).findByText(/Public tracking off/)).toBeInTheDocument();
  });

  it("says when a source asks next, and asks it now on request", async () => {
    const id = "00000000-0000-4000-8000-0000000000c2";
    const source = {
      connection_id: "c-lookup",
      provider: "lookup",
      label: "Lookup tracking",
      kind: "tracking" as const,
      role: "primary" as const,
      read_by: null,
      last_seen_at: "2026-11-18T09:00:00.000Z",
      ignored: false,
      answer: null,
      answered_at: null,
      next_ask_at: "2026-11-18T12:00:00.000Z",
      lead: false,
    };
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/settings": () => ({ body: { home: null } }),
      [`GET /api/v1/parcels/${id}`]: () => ({
        body: parcelDetail({ id, connections: [source] }),
      }),
      [`POST /api/v1/parcels/${id}/sources/c-lookup/ask`]: () => ({
        status: 202,
        body: { deferred_until: null },
      }),
      "GET /api/v1/parcels": () => ({ body: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/parcels/${id}`);
    const sources = await screen.findByRole("region", { name: "Sources" });
    expect(within(sources).getByText(/not answered yet/)).toBeInTheDocument();
    expect(within(sources).getByText(/asks next/)).toBeInTheDocument();
    await user.click(within(sources).getByRole("button", { name: /Ask now/ }));
    const post = calls.find((call) => call.method === "POST");
    expect(post?.path).toBe(`/api/v1/parcels/${id}/sources/c-lookup/ask`);
  });
});

describe("parcel timeline", () => {
  it("folds a long history to the newest entries until asked for the rest", async () => {
    const id = "00000000-0000-4000-8000-0000000000b2";
    const timeline = Array.from({ length: 10 }, (_, n) => ({
      value: null,
      status: null,
      text: `Scan ${String(n + 1)}`,
      location: null,
      stops_away: null,
      stops_more: false,
      latitude: null,
      longitude: null,
      distance_km: null,
      provider: null,
      at: `2026-11-18T${String(n + 10)}:00:00.000Z`,
      kind: "tracking" as const,
    }));
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/settings": () => ({ body: { home: null } }),
      [`GET /api/v1/parcels/${id}`]: () => ({ body: parcelDetail({ id, timeline }) }),
    });
    const user = userEvent.setup();
    renderApp(`/parcels/${id}`);
    const heading = await screen.findByRole("heading", { name: "Timeline" });
    const section = heading.closest("section") ?? document.body;
    expect(within(section).getAllByRole("listitem")).toHaveLength(8);
    expect(within(section).getByText("Scan 10")).toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Show more (2)" }));
    expect(within(section).getAllByRole("listitem")).toHaveLength(10);
    expect(within(section).queryByRole("button", { name: /Show more/ })).toBeNull();
  });

  it("tells the order, scans and courier map newest on top, and when it usually arrives", async () => {
    const id = "00000000-0000-4000-8000-0000000000b1";
    const empty = {
      value: null,
      status: null,
      text: null,
      location: null,
      stops_away: null,
      stops_more: false,
      latitude: null,
      longitude: null,
      distance_km: null,
      provider: null,
    };
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/settings": () => ({ body: { home: null } }),
      [`GET /api/v1/parcels/${id}`]: () => ({
        body: parcelDetail({
          id,
          sender: null,
          pickup_point: null,
          status: "out_for_delivery",
          timeline: [
            { ...empty, at: "2026-11-16T10:00:00.000Z", kind: "order", value: "ordered" },
            { ...empty, at: "2026-11-17T10:00:00.000Z", kind: "order", value: "shipped" },
            {
              ...empty,
              at: "2026-11-18T08:00:00.000Z",
              kind: "tracking",
              status: "out_for_delivery",
              text: "Out for delivery",
              location: "Testtown",
              distance_km: 255,
              provider: "testpost",
            },
            { ...empty, at: "2026-11-18T10:00:00.000Z", kind: "live", stops_away: 2 },
          ],
          trip: { distance_km: 300, hours: 26.5, speed_kmh: 11 },
          // The server says how far from home; no home setting is needed in the browser.
          location: {
            latitude: 50,
            longitude: 8,
            source: "event",
            precision: "exact",
            name: "Testtown",
            address: null,
            at: "2026-11-18T08:00:00.000Z",
            home_km: 0.68,
          },
          prediction: {
            at: "2026-11-18T12:00:00.000Z",
            from: "2026-11-18T11:00:00.000Z",
            to: "2026-11-18T13:00:00.000Z",
            step: {
              kind: "tracking",
              at: "2026-11-18T08:00:00.000Z",
              text: "Out for delivery",
              status: "out_for_delivery",
              stops_away: null,
              location: "Testtown",
              distance_km: null,
            },
            basis: "place",
            usual_minutes: 240,
            samples: 5,
            differs: true,
          },
        }),
      }),
    });
    renderApp(`/parcels/${id}`);
    const timeline = await screen.findByRole("heading", { name: "Timeline" });
    const lines = within(timeline.closest("section") ?? document.body).getAllByRole("listitem");
    expect(
      lines.map((line) => line.querySelector(".timeline-text")?.firstChild?.textContent),
    ).toEqual(["2 stops away", "Out for delivery", "Order: Shipped", "Order placed"]);
    // Each scan names its source, small, after its text.
    expect(screen.getByTitle("Reported by testpost")).toHaveTextContent("testpost");
    expect(screen.getByText("Usually arrives")).toBeInTheDocument();
    expect(
      screen.getByText(/5 earlier parcels took about 4 hr from “Out for delivery” in Testtown/),
    ).toBeInTheDocument();
    expect(screen.getByText("+255 km", { exact: false })).toHaveAttribute(
      "title",
      "Straight line from the scan before",
    );
    expect(screen.getByText(/300 km in 1 day 2 hr.*on average 11 km\/h/)).toBeInTheDocument();
    expect(screen.getByText(/680 m away/)).toBeInTheDocument();
    // Rows without a value are left out.
    expect(screen.queryByText("Sender")).toBeNull();
    expect(screen.queryByText("Pickup point")).toBeNull();
  });
});
