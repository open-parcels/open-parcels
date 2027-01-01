import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { CarrierAction, Connection, Job } from "../api/types";
import { ConnectionStateBadge } from "../parcels/badges";
import { carrier, mockApi, renderApp, SIGNED_IN } from "../test/helpers";

describe("a connection that ran but had nothing to do", () => {
  it("shows Idle from the server's idle state", () => {
    render(<ConnectionStateBadge state="idle" lastOkAt={null} />);
    expect(screen.getByText("Idle", { selector: ".badge" })).toBeInTheDocument();
  });

  it("does not guess Idle from the detail text of an OK connection", () => {
    render(<ConnectionStateBadge state="ok" lastOkAt="2026-11-01T10:00:00.000Z" />);
    expect(screen.getByText("OK", { selector: ".badge" })).toBeInTheDocument();
  });
});

describe("connections", () => {
  const disabled: Connection = {
    id: "s3",
    provider: "dhl",
    kind: "account",
    label: "DHL account",
    config: {},
    has_secret: false,
    state: "disabled",
    state_reason: null,
    carrier_message: null,
    next_run_at: null,
    last_run_at: null,
    last_ok_at: null,
  };

  it("offers neither Sync now nor Sign in on a disabled connection", async () => {
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/connections": () => ({ body: [disabled] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
    });
    renderApp("/integrations");
    await screen.findByRole("heading", { name: "DHL account" });
    expect(screen.getByRole("button", { name: "Enable" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sign in/ })).not.toBeInTheDocument();
  });

  it("asks for an inbox's username and password while adding it (#27)", async () => {
    const text = (title: string) => ({ type: "string", title });
    const typed = ["made", "up"].join("-");
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/connections": () => ({ body: [] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/inbox-form": () => ({
        body: {
          provider: "imap",
          config_schema: {
            type: "object",
            properties: { host: text("IMAP server") },
            required: ["host"],
          },
          secret_schema: {
            type: "object",
            properties: { username: text("Username"), password: text("Password") },
            required: ["username", "password"],
          },
          actions: [],
          readers: [],
        },
      }),
      "POST /api/v1/connections": () => ({
        status: 201,
        body: { ...disabled, provider: "imap", kind: "mail", label: "Inbox", has_secret: true },
      }),
    });
    const user = userEvent.setup();
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: "Add a connection" }));
    await user.click(await screen.findByRole("button", { name: /Inbox/ }));
    await user.type(await screen.findByLabelText(/IMAP server/), "imap.example.org");
    await user.type(screen.getByLabelText(/Username/), "someone");
    await user.type(screen.getByLabelText(/Password/), typed);
    await user.click(screen.getByRole("button", { name: "Add connection" }));
    await waitFor(() => {
      const sent = calls.find(
        (call) => call.method === "POST" && call.path.endsWith("connections"),
      );
      expect(sent?.body).toMatchObject({
        provider: "imap",
        kind: "mail",
        config: { host: "imap.example.org" },
        secret: { username: "someone", password: typed },
      });
    });
  });

  it("shows the server's parcel counts per connection, without loading the parcels", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/connections": () => ({ body: [{ ...disabled, state: "ok" }] }),
      "GET /api/v1/carriers": () => ({ body: [] }),
      "GET /api/v1/parcels/counts": () => ({
        body: {
          active: 7,
          delivered: 40,
          archived: 30,
          carriers: [],
          connections: [{ connection_id: "s3", active: 3, delivered: 21, total: 25 }],
        },
      }),
    });
    renderApp("/integrations");
    await screen.findByRole("heading", { name: "DHL account" });
    for (const value of ["7", "3", "21", "25"]) {
      expect(await screen.findByText(value, { selector: ".connection-stat-value" })).toBeVisible();
    }
    expect(calls.some((call) => call.path === "/api/v1/parcels")).toBe(false);
  });

  it("shows a connection that never had a successful run as not run yet, never OK", async () => {
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/connections": () => ({
        body: [{ ...disabled, state: "ok", state_reason: "not_run_yet" }],
      }),
      "GET /api/v1/carriers": () => ({ body: [] }),
    });
    renderApp("/integrations");
    await screen.findByRole("heading", { name: "DHL account" });
    expect(screen.getByText("Not run yet", { selector: ".badge" })).toBeInTheDocument();
    expect(
      screen.getByText("Not run yet.", { selector: ".connection-detail" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("OK", { selector: ".badge" })).not.toBeInTheDocument();
  });

  const importHistory: CarrierAction = {
    id: "import_history",
    kind: "task",
    label: "Import history",
    description: null,
    connection_kinds: ["account"],
    when_state: ["ok", "idle"],
    weight: "light",
    confirm: "This takes a while.",
    destructive: false,
    expose_to_ha: true,
    cooldown_minutes: 0,
    input_schema: null,
    input_required: false,
  };
  const running: Job = {
    id: "00000000-0000-4000-8000-000000000001",
    connection_id: "s3",
    provider: "dhl",
    action: "import_history",
    state: "running",
    reason: null,
    progress: { done: 2, total: 5, phase: "2024: page 3" },
    summary: null,
    created_at: "2026-11-01T10:00:00.000Z",
    started_at: "2026-11-01T10:00:00.000Z",
    updated_at: "2026-11-01T10:05:00.000Z",
    finished_at: null,
    resume_at: null,
  };

  it("shows a connection's job with its progress, and starts and cancels jobs", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/connections": () => ({ body: [{ ...disabled, state: "ok" }] }),
      "GET /api/v1/carriers": () => ({
        body: [
          {
            id: "dhl",
            name: "DHL",
            countries: ["DE"],
            aliases: [],
            logo: null,
            connection_kinds: ["account"],
            fallback: false,
            sign_in: "none",
            sign_in_flows: [],
            config_schema: {},
            secret_schema: {},
            actions: [importHistory],
            themes: [],
          },
        ],
      }),
      "GET /api/v1/jobs": () => ({ body: [running] }),
      "GET /api/v1/connections/s3/actions": () => ({
        body: [{ ...importHistory, available: false, cooldown_until: null }],
      }),
      [`POST /api/v1/jobs/${running.id}/cancel`]: () => ({
        body: { ...running, state: "running" },
      }),
    });
    const user = userEvent.setup();
    renderApp("/integrations");
    expect(await screen.findByText("Running", { selector: ".badge" })).toBeInTheDocument();
    expect(screen.getByText(/2 of 5 · 2024: page 3/)).toBeInTheDocument();
    // One job per connection: the action waits until this one ends.
    expect(screen.getByRole("button", { name: "Import history…" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(calls.map((call) => `${call.method} ${call.path}`)).toContain(
        `POST /api/v1/jobs/${running.id}/cancel`,
      );
    });
  });

  it.each([
    [false, true],
    [true, false],
  ])(
    "offers an action only when the server says it may start (available %s, AU-2-21)",
    async (available, disabledButton) => {
      mockApi({
        "GET /api/v1/session": () => ({ body: SIGNED_IN }),
        "GET /api/v1/connections": () => ({ body: [{ ...disabled, state: "ok" }] }),
        "GET /api/v1/carriers": () => ({
          body: [carrier("dhl", "DHL", { actions: [importHistory] })],
        }),
        "GET /api/v1/jobs": () => ({ body: [] }),
        // A cooldown the carrier list cannot know about.
        "GET /api/v1/connections/s3/actions": () => ({
          body: [
            {
              ...importHistory,
              available,
              cooldown_until: available ? null : "2026-11-02T10:00:00.000Z",
            },
          ],
        }),
      });
      renderApp("/integrations");
      const button = await screen.findByRole("button", { name: "Import history…" });
      await waitFor(() => {
        expect(button.hasAttribute("disabled")).toBe(disabledButton);
      });
    },
  );

  it("switches the provider's theme from its connection card", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/connections": () => ({ body: [{ ...disabled, state: "ok" }] }),
      "GET /api/v1/carriers": () => ({
        body: [
          carrier("dhl", "DHL", { themes: [{ id: "carrier_dhl", name: "DHL", enabled: false }] }),
        ],
      }),
      "PUT /api/v1/carriers/dhl/themes/carrier_dhl": () => ({ status: 204 }),
    });
    const user = userEvent.setup();
    renderApp("/integrations");
    const [box] = await screen.findAllByRole("checkbox", { name: "Enable theme" });
    expect(box).not.toBeChecked();
    if (box === undefined) throw new Error("no checkbox");
    await user.click(box);
    await waitFor(() => {
      expect(
        calls.find(
          (call) =>
            call.method === "PUT" && call.path === "/api/v1/carriers/dhl/themes/carrier_dhl",
        )?.body,
      ).toEqual({ enabled: true });
    });
  });

  it("names each theme's switch when the provider ships several", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/connections": () => ({ body: [{ ...disabled, state: "ok" }] }),
      "GET /api/v1/carriers": () => ({
        body: [
          carrier("dhl", "DHL", {
            themes: [
              { id: "carrier_dhl", name: "DHL", enabled: true },
              { id: "carrier_deutsche_post", name: "Deutsche Post", enabled: false },
            ],
          }),
        ],
      }),
      "PUT /api/v1/carriers/dhl/themes/carrier_deutsche_post": () => ({ status: 204 }),
    });
    const user = userEvent.setup();
    renderApp("/integrations");
    const [dhl] = await screen.findAllByRole("checkbox", { name: "Enable theme (DHL)" });
    expect(dhl).toBeChecked();
    const [post] = screen.getAllByRole("checkbox", { name: "Enable theme (Deutsche Post)" });
    if (post === undefined) throw new Error("no checkbox");
    expect(post).not.toBeChecked();
    await user.click(post);
    await waitFor(() => {
      expect(
        calls.find(
          (call) =>
            call.method === "PUT" &&
            call.path === "/api/v1/carriers/dhl/themes/carrier_deutsche_post",
        )?.body,
      ).toEqual({ enabled: true });
    });
  });

  it("shows no theme switch for a provider without a theme", async () => {
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/connections": () => ({ body: [{ ...disabled, state: "ok" }] }),
      "GET /api/v1/carriers": () => ({
        body: [carrier("dhl", "DHL", { themes: [] })],
      }),
    });
    renderApp("/integrations");
    await screen.findByRole("heading", { name: "DHL account" });
    expect(screen.queryByRole("checkbox", { name: "Enable theme" })).not.toBeInTheDocument();
  });
});
