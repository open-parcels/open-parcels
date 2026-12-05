import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderApp, SIGNED_IN } from "../test/helpers";
import type { TailscaleSettings, TailscaleView } from "./tailscale";

// Leaflet needs a real browser; the home card's map is not what these tests are about.
vi.mock("../map/SharedMap", () => ({ SharedMap: () => null }));

/* A made-up tailnet; every name and address here is invented. */

const SETTINGS: TailscaleSettings = {
  enabled: true,
  hostname: "parcels",
  publish: "tailnet",
  serve_port: 3000,
  serve_protocol: "https",
  serve_protocol_port: 443,
  serve_path: "/",
  serve_http: true,
  ssh: false,
  accept_routes: false,
  advertise_routes: [],
  exit_node: "",
  advertise_exit_node: false,
  extra_args: [],
  tailscaled_args: [],
};

const STATUS: NonNullable<TailscaleView["status"]> = {
  backend_state: "Running",
  auth_url: null,
  hostname: "parcels",
  dns_name: "parcels.example.ts.net",
  ips: ["100.64.0.10"],
  online: true,
  tailnet: "made-up@example.com",
  funnel_allowed: false,
  health: [],
  exit_nodes: [{ ip: "100.64.0.20", name: "exit-box", online: true, active: false }],
};

function view(overrides: Partial<TailscaleView> = {}): TailscaleView {
  return {
    available: true,
    state_dir_set: true,
    settings: SETTINGS,
    defaults: SETTINGS,
    overridden: [],
    auth_key_in_env: false,
    status: STATUS,
    published: "tailnet",
    login_pending: false,
    error: null,
    ...overrides,
  };
}

const BASE_ROUTES = {
  "GET /api/v1/session": () => ({ body: SIGNED_IN }),
  "GET /api/v1/carriers": () => ({ body: [] }),
  "GET /api/v1/settings": () => ({ body: { home: null, parcel_label: "tracking_number" } }),
  "GET /api/v1/settings/config": () => ({ body: [] }),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the Tailscale card", () => {
  it("shows the status and sends only what changed", async () => {
    let current = view();
    const calls = mockApi({
      ...BASE_ROUTES,
      "GET /api/v1/tailscale": () => ({ body: current }),
      "PATCH /api/v1/tailscale": (request) => {
        const change = request.body as Partial<TailscaleSettings>;
        current = view({
          settings: { ...SETTINGS, ...change },
          overridden: Object.keys(change),
          published: change.publish ?? "tailnet",
        });
        return { body: current };
      },
    });
    const user = userEvent.setup();
    renderApp("/settings");

    const card = await screen.findByRole("region", { name: "Tailscale" }, { timeout: 5000 });
    expect(await within(card).findByText("Connected")).toBeInTheDocument();
    expect(
      within(card).getByRole("link", { name: "https://parcels.example.ts.net/" }),
    ).toBeVisible();
    expect(within(card).getByRole("option", { name: "exit-box" })).toBeInTheDocument();

    const publish = within(card).getByRole("combobox", { name: "Publish the server" });
    await user.selectOptions(publish, "public");
    expect(within(card).getByRole("alert")).toHaveTextContent(/anyone on the internet/);
    expect(within(card).getByRole("alert")).toHaveTextContent(/does not grant this machine Funnel/);

    await user.selectOptions(publish, "off");
    await user.click(within(card).getByRole("button", { name: "Apply" }));
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ publish: "off" });
    expect(await within(card).findByText("Saved here: publish")).toBeInTheDocument();
  });

  it("explains how to switch Tailscale on when the container has it off", async () => {
    mockApi({
      ...BASE_ROUTES,
      "GET /api/v1/tailscale": () => ({
        body: view({ available: false, state_dir_set: false, status: null, published: null }),
      }),
    });
    renderApp("/settings");
    const card = await screen.findByRole("region", { name: "Tailscale" }, { timeout: 5000 });
    expect(await within(card).findByText(/set TS_STATE_DIR/)).toBeInTheDocument();
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers a key or a login link while signed out", async () => {
    mockApi({
      ...BASE_ROUTES,
      "GET /api/v1/tailscale": () => ({
        body: view({
          status: { ...STATUS, backend_state: "NeedsLogin", dns_name: null },
          published: "off",
        }),
      }),
      "POST /api/v1/tailscale/sign-in": () => ({
        body: { login_url: "https://login.example.com/a/made-up" },
      }),
    });
    const user = userEvent.setup();
    renderApp("/settings");
    const card = await screen.findByRole("region", { name: "Tailscale" }, { timeout: 5000 });
    await user.click(await within(card).findByRole("button", { name: "Get login link" }));
    expect(await within(card).findByRole("link", { name: "Open the login link" })).toHaveAttribute(
      "href",
      "https://login.example.com/a/made-up",
    );
  });
});
