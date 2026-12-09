// The phone menu: a sheet with the account first, the sections as labelled rows, and Language as
// a list inside it (the theme pickers are in the footer). jsdom has no media queries, so the wide-screen controls are rendered
// too; the sheet is queried by its role.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderApp, SIGNED_IN } from "../test/helpers";

const ANONYMOUS = {
  authenticated: false,
  method: "anonymous",
  role: "reader",
  scopes: ["read"],
  csrf_token: null,
  reader_required: false,
  setup_required: false,
};

async function openSheet(session: object): Promise<{
  user: ReturnType<typeof userEvent.setup>;
  sheet: HTMLElement;
}> {
  mockApi({
    "GET /api/v1/session": () => ({ body: session }),
    "GET /api/v1/parcels": () => ({ body: [] }),
  });
  const user = userEvent.setup();
  renderApp();
  const button = await screen.findByRole("button", { name: "Menu" });
  expect(button).toHaveAttribute("aria-haspopup", "dialog");
  await user.click(button);
  return { user, sheet: screen.getByRole("dialog", { name: "Menu" }) };
}

describe("phone menu", () => {
  it("lists the account first, then the sections, then Language", async () => {
    const { sheet } = await openSheet(ANONYMOUS);
    expect(sheet).toHaveClass("sheet");
    const controls = Array.from(
      sheet.querySelectorAll("button, a"),
      (control) => control.textContent,
    );
    expect(controls).toEqual([
      "×",
      "Log in",
      "Sources",
      "Notifications",
      "Carrier plugins",
      "Themes",
      expect.stringMatching(/^Language/u),
    ]);
    expect(within(sheet).getByRole("region", { name: "Integrations" })).toBeInTheDocument();
    // Admin only for the admin.
    expect(within(sheet).queryByRole("region", { name: "Admin" })).toBeNull();
    const result = await axe.run(sheet, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });

  it("shows the Admin sections to the admin and Log out for a session", async () => {
    const { sheet } = await openSheet(SIGNED_IN);
    const admin = within(sheet).getByRole("region", { name: "Admin" });
    expect(
      within(admin)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Settings", "Status", "API tokens", "API"]);
    // The API reference is the server's own page, relative to the base, in a new tab.
    const api = within(admin).getByRole("link", { name: "API" });
    expect(api).toHaveAttribute("href", "api/v1/docs");
    expect(api).toHaveAttribute("target", "_blank");
    expect(within(sheet).getByRole("button", { name: "Log out" })).toBeInTheDocument();
  });

  it("opens Language as a list of radio buttons and goes back", async () => {
    const { user, sheet } = await openSheet(ANONYMOUS);
    await user.click(within(sheet).getByRole("button", { name: /^Language/u }));
    const back = within(sheet).getByRole("button", { name: "Back" });
    expect(back).toHaveFocus();
    const group = within(sheet).getByRole("group", { name: "Language" });
    expect(within(group).getByRole("radio", { name: "Automatic (browser)" })).toBeChecked();
    expect(within(sheet).queryByRole("button", { name: /^Theme/u })).toBeNull();
    await user.click(back);
    await waitFor(() => {
      expect(within(sheet).getByRole("button", { name: /^Language/u })).toHaveFocus();
    });
  });

  it("offers Log in, which opens the login page", async () => {
    const { user, sheet } = await openSheet(ANONYMOUS);
    await user.click(within(sheet).getByRole("button", { name: "Log in" }));
    expect(await screen.findByLabelText("Password")).toBeInTheDocument();
  });
});

vi.mock("../map/SharedMap", () => ({ SharedMap: () => null }));
