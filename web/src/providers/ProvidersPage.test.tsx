import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { carrier, mockApi, renderApp, SIGNED_IN } from "../test/helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

const REPO = "https://github.com/example/op-extras";
const COMMIT = "1".repeat(40);

const INSTALLED = {
  items: [
    {
      kind: "provider",
      id: "zalando",
      name: "Zalando",
      tier: "verified",
      version: "1.0.32",
      repository: "https://github.com/open-parcels/open-parcels-providers",
      commit: COMMIT,
      auto_update: true,
      auto_update_fixed: false,
      previous_version: null,
      blocked: null,
      update: null,
      preview: null,
      reads_email_from: [".zalando.de", ".zalando.at"],
      declarative: true,
      switched_off: false,
      countries: ["DE", "AT"],
    },
    {
      kind: "provider",
      id: "dhl",
      name: "DHL",
      tier: "builtin",
      version: null,
      repository: null,
      commit: null,
      auto_update: true,
      auto_update_fixed: true,
      previous_version: null,
      blocked: null,
      update: null,
      preview: null,
      reads_email_from: [],
      declarative: false,
      switched_off: false,
      countries: ["*"],
    },
    {
      kind: "provider",
      id: "hrvatska_posta",
      name: "Hrvatska pošta",
      tier: "verified",
      version: "1.0.32",
      repository: "https://github.com/open-parcels/open-parcels-providers",
      commit: COMMIT,
      auto_update: true,
      auto_update_fixed: false,
      previous_version: null,
      blocked: null,
      update: null,
      preview: null,
      reads_email_from: [],
      declarative: false,
      switched_off: false,
      countries: ["HR"],
    },
    {
      kind: "theme",
      id: "paper_copy",
      name: "Paper copy",
      tier: "custom",
      version: "v1.0.0",
      repository: REPO,
      commit: COMMIT,
      auto_update: false,
      auto_update_fixed: false,
      previous_version: null,
      blocked: null,
      update: null,
      preview: null,
      reads_email_from: [],
      declarative: false,
      switched_off: false,
      countries: [],
    },
    {
      kind: "theme",
      id: "carrier_dhl",
      name: "DHL",
      tier: "verified",
      version: "1.0.25",
      repository: "https://github.com/open-parcels/open-parcels-providers",
      commit: COMMIT,
      auto_update: true,
      auto_update_fixed: false,
      previous_version: null,
      blocked: null,
      update: null,
      preview: "/api/v1/themes/carrier_dhl/files/preview.webp?v=abc",
      reads_email_from: [],
      declarative: false,
      switched_off: false,
      countries: [],
    },
    {
      kind: "theme",
      id: "default",
      name: "Open Parcels",
      tier: "builtin",
      version: null,
      repository: null,
      commit: null,
      auto_update: true,
      auto_update_fixed: true,
      previous_version: null,
      blocked: null,
      update: null,
      preview: "/api/v1/themes/default/files/preview.webp?v=def",
      reads_email_from: [],
      declarative: false,
      switched_off: false,
      countries: [],
    },
  ],
  registry: { checked_at: "2026-11-18T12:00:00.000Z", stale_days: 0, error: null },
  remote: true,
  community: true,
  official_set: {
    state: "ready",
    error: null,
    checked_at: "2026-11-18T12:00:00.000Z",
    retry_at: null,
    version: "v1.0.28",
    progress: null,
    paused_until: null,
  },
};

const COMMUNITY = {
  items: [
    {
      kind: null,
      id: null,
      name: "op-extras",
      description: "Extras",
      tier: "community",
      repository: REPO,
      version: null,
      commit: null,
      stars: 3,
      updated_at: "2026-11-17T00:00:00Z",
      installed: false,
      similar_to: "dhl",
    },
  ],
  checked_at: "2026-11-18T12:00:00.000Z",
  error: null,
};

const OFFER = {
  repository: REPO,
  version: "v1.0.0",
  commit: COMMIT,
  items: [
    {
      kind: "theme",
      id: "night",
      name: "Night",
      folder: "themes/night",
      description: null,
      hosts: [],
      email_domains: [],
      refusal: null,
      detail: null,
    },
    {
      kind: "provider",
      id: "extra_carrier",
      name: "Extra",
      folder: "providers/extra_carrier",
      description: null,
      hosts: ["api.extra.example"],
      email_domains: [".extra.example"],
      refusal: "needs_bundles",
      detail: null,
    },
  ],
};

function section(name: string): HTMLElement {
  return screen.getByRole("region", { name });
}

describe("providers page", () => {
  it("switches one provider off, or all of other countries at once (#33)", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/providers/installed": () => ({ body: INSTALLED }),
      "PUT /api/v1/providers/switches": () => ({ status: 204 }),
    });
    const user = userEvent.setup();
    renderApp("/providers");
    const plugins = await screen.findByRole("region", { name: "Carrier plugins" });
    const card = (await within(plugins).findByText("Hrvatska pošta")).closest("li");
    if (card === null) throw new Error("no card");
    await user.click(within(card).getByRole("checkbox", { name: "In use" }));
    await waitFor(() => {
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
        ids: ["hrvatska_posta"],
        on: false,
      });
    });

    vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.selectOptions(within(plugins).getByRole("combobox", { name: "Country" }), "DE");
    expect(within(plugins).queryByText("Hrvatska pošta")).not.toBeInTheDocument();
    await user.click(
      within(plugins).getByRole("button", { name: "Switch off those of other countries (1)" }),
    );
    // DHL is worldwide: not another country's.
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PUT").at(-1)?.body).toEqual({
        ids: ["hrvatska_posta"],
        on: false,
      });
    });
  });

  it("says while the official providers install, and when the repository is unreachable", async () => {
    const official = (state: string) => ({
      ...INSTALLED,
      official_set: {
        ...INSTALLED.official_set,
        state,
        error: state === "unreachable" ? "fetch failed" : null,
        retry_at: state === "unreachable" ? "2026-11-18T12:05:00.000Z" : null,
        progress: state === "installing" ? { done: 12, total: 180 } : null,
      },
    });
    let state = "installing";
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/providers/installed": () => ({ body: official(state) }),
    });
    const { unmount } = renderApp("/providers");
    expect(
      (await screen.findAllByText("Installing the official providers and themes… 12 of 180 done"))
        .length,
    ).toBeGreaterThan(0);
    unmount();
    state = "unreachable";
    renderApp("/providers");
    expect(
      (await screen.findAllByText(/Couldn't reach the official repository \(fetch failed\)/))
        .length,
    ).toBeGreaterThan(0);
  });

  it("shows tiers and switches auto-update of an installed item", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/providers/installed": () => ({ body: INSTALLED }),
      "PATCH /api/v1/providers/theme/paper_copy": () => ({ status: 204 }),
    });
    renderApp("/providers");
    expect(await screen.findByText("Paper copy")).toBeInTheDocument();
    const plugins = section("Carrier plugins");
    // Themes have a section of their own.
    expect(within(plugins).queryByText("Paper copy")).toBeNull();
    expect(within(plugins).getByText("Built in")).toBeInTheDocument();
    // A built-in item updates with the server: there is nothing to switch.
    expect(
      within(within(plugins).getByText("DHL").closest("li") ?? document.body).queryByRole(
        "checkbox",
        { name: "Update automatically" },
      ),
    ).toBeNull();
    const themes = section("Themes");
    const paper = within(themes).getByText("Paper copy").closest("li") ?? document.body;
    expect(within(paper).getByText("Custom")).toBeInTheDocument();
    // Where it comes from: its repository.
    expect(within(paper).getByText("example/op-extras")).toBeInTheDocument();
    // A declarative provider: email rules only, with the senders it reads.
    const zalando = within(plugins).getByText("Zalando").closest("li") ?? document.body;
    expect(within(zalando).getByText("Email rules only")).toBeInTheDocument();
    expect(
      within(zalando).getByText("Reads emails from zalando.de, zalando.at"),
    ).toBeInTheDocument();
    await user.click(within(paper).getByRole("checkbox", { name: "Update automatically" }));
    await waitFor(() => {
      expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ auto_update: true });
    });
  });

  it("shows a theme's picture, its origin and a carrier theme's Enable theme switch", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/providers/installed": () => ({ body: INSTALLED }),
      "GET /api/v1/carriers": () => ({
        body: [
          carrier("dhl", "DHL Paket", {
            themes: [{ id: "carrier_dhl", name: "DHL", enabled: true }],
          }),
        ],
      }),
      "PUT /api/v1/carriers/dhl/themes/carrier_dhl": () => ({ status: 204 }),
    });
    renderApp("/providers");
    await screen.findByText("Paper copy");
    const themes = section("Themes");
    // Built-in first, then by name, ignoring case.
    expect(
      within(themes)
        .getAllByRole("listitem")
        .map((card) => card.querySelector("strong")?.textContent),
    ).toEqual(["Open Parcels", "DHL", "Paper copy"]);
    // One card per theme, with its picture and where it comes from.
    const builtIn = within(themes).getByRole("img", {
      name: "Open Parcels: the parcels page in this theme",
    });
    expect(builtIn).toHaveAttribute(
      "src",
      expect.stringContaining("/api/v1/themes/default/files/preview.webp"),
    );
    expect(
      within(builtIn.closest("li") ?? document.body).getAllByText("Open Parcels"),
    ).toHaveLength(2);
    const card =
      within(themes)
        .getByRole("img", { name: "DHL: the parcels page in this theme" })
        .closest("li") ?? document.body;
    expect(await within(card).findByText("DHL Paket")).toBeInTheDocument();
    // The switch is on the theme's card, not the provider's.
    const plugins = section("Carrier plugins");
    expect(within(plugins).queryByRole("checkbox", { name: "Enable theme" })).toBeNull();
    const box = await within(card).findByRole("checkbox", { name: "Enable theme" });
    expect(box).toBeChecked();
    await user.click(box);
    await waitFor(() => {
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ enabled: false });
    });
  });

  it("installs a community theme only after the warning is acknowledged", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/providers/installed": () => ({ body: INSTALLED }),
      "GET /api/v1/providers/available": () => ({ body: COMMUNITY }),
      "POST /api/v1/providers/check": () => ({ body: OFFER }),
      "POST /api/v1/providers/install": () => ({
        body: { ...INSTALLED.items[1], id: "night", name: "Night", tier: "community" },
      }),
    });
    renderApp("/providers");
    await screen.findByText("Paper copy");
    const plugins = section("Carrier plugins");
    await user.click(within(plugins).getByRole("radio", { name: "Available" }));
    await user.click(await within(plugins).findByRole("radio", { name: "Community" }));
    expect(await screen.findByText('Looks similar to "dhl"')).toBeInTheDocument();
    await user.click(within(plugins).getByRole("button", { name: "Check" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Check repository" }));
    expect(await within(dialog).findByText(/brings no built code/)).toBeInTheDocument();
    const install = within(dialog).getByRole("button", { name: "Install" });
    expect(install).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Copy review prompt" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`${REPO} at commit ${COMMIT}`));
    expect(await within(dialog).findByText("Copied")).toBeInTheDocument();
    // Plain HTTP on the LAN: no clipboard, so the prompt is shown for a manual copy (AU-2-13).
    Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
    await user.click(within(dialog).getByRole("button", { name: "Copy review prompt" }));
    expect(await within(dialog).findByText(/copy it by hand/)).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(`${REPO} at commit ${COMMIT}`))).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(window, "isSecureContext");
    await user.click(
      within(dialog).getByRole("checkbox", { name: "I understand this code is unreviewed." }),
    );
    await user.click(install);
    await waitFor(() => {
      expect(calls.find((call) => call.path.endsWith("/install"))?.body).toEqual({
        url: REPO,
        ref: COMMIT,
        kind: "theme",
        id: "night",
        source: "community",
      });
    });
  });

  it("words the Themes section's Available tab for themes", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/providers/installed": () => ({ body: INSTALLED }),
      "GET /api/v1/providers/available": () => ({
        body: { items: [], checked_at: null, error: null },
      }),
    });
    renderApp("/providers");
    await screen.findByText("Paper copy");
    const themes = section("Themes");
    await user.click(within(themes).getByRole("radio", { name: "Available" }));
    expect(
      await within(themes).findByText("The registry lists no verified themes yet."),
    ).toBeInTheDocument();
    await user.click(within(themes).getByRole("radio", { name: "Community" }));
    expect(
      within(themes).getByText(/Carrier plugins → Available → Community/u),
    ).toBeInTheDocument();
  });
});
