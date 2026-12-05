// The header's menus, built on the one Menu: the WAI-ARIA menu button keyboard model, where the
// current entry is marked, and where the focus goes after choosing a section.
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderApp, SIGNED_IN } from "../../test/helpers";
import { setCurrentSection } from "../sections";
import { anchorGone, placeMenu } from "./placement";

// Leaflet needs a real browser.
vi.mock("../../map/SharedMap", () => ({ SharedMap: () => null }));

function signedIn(): void {
  mockApi({
    "GET /api/v1/session": () => ({ body: SIGNED_IN }),
    "GET /api/v1/parcels": () => ({ body: [] }),
    "GET /api/v1/settings": () => ({ body: { home: null, parcel_label: "tracking_number" } }),
    "GET /api/v1/settings/config": () => ({ body: [] }),
    "GET /api/v1/tokens": () => ({ body: [] }),
    "GET /api/v1/logins": () => ({ body: [] }),
  });
}

describe("section menus", () => {
  it("follow the menu button pattern from the keyboard", async () => {
    signedIn();
    const user = userEvent.setup();
    renderApp("/");
    const toggle = await screen.findByRole("button", { name: "Admin: sections" });
    expect(toggle).toHaveAttribute("aria-haspopup", "menu");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    // The label is a link to the page itself.
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("href", "/admin");

    toggle.focus();
    await user.keyboard("{ArrowDown}");
    const menu = screen.getByRole("menu", { name: "Admin" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", menu.id);
    expect(menu).toHaveAttribute("popover", "manual");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Settings", "Status", "API tokens"]);
    expect(items[0]).toHaveFocus();
    const result = await axe.run(menu, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);

    await user.keyboard("{ArrowUp}");
    expect(items[2]).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(items[0]).toHaveFocus();
    await user.keyboard("{End}");
    expect(items[2]).toHaveFocus();
    await user.keyboard("{Home}");
    expect(items[0]).toHaveFocus();
    await user.keyboard("s");
    expect(items[1]).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(toggle).toHaveFocus();

    await user.keyboard("{ArrowUp}");
    expect(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "API tokens" }),
    ).toHaveFocus();
    await user.keyboard("{Tab}");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("close on Escape even when the focus is elsewhere, and on a click outside", async () => {
    signedIn();
    const user = userEvent.setup();
    renderApp("/");
    const toggle = await screen.findByRole("button", { name: "Integrations: sections" });
    await user.click(toggle);
    expect(screen.getByRole("menu", { name: "Integrations" })).toBeInTheDocument();
    act(() => {
      (document.activeElement as HTMLElement).blur();
    });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();

    await user.click(toggle);
    await user.click(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("mark only the section in view, and move the focus to a chosen section's heading", async () => {
    signedIn();
    const user = userEvent.setup();
    renderApp("/admin");
    const heading = await screen.findByRole("heading", { name: "API tokens", level: 2 });
    // Only the page's link is the current page, not every link to one of its sections.
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("aria-current", "page");
    act(() => {
      setCurrentSection("status");
    });
    await user.click(screen.getByRole("button", { name: "Admin: sections" }));
    const menu = screen.getByRole("menu", { name: "Admin" });
    const current = within(menu)
      .getAllByRole("menuitem")
      .filter((item) => item.hasAttribute("aria-current"));
    expect(current.map((item) => item.textContent)).toEqual(["Status"]);
    expect(document.querySelectorAll("[aria-current='page']")).toHaveLength(1);

    await user.click(within(menu).getByRole("menuitem", { name: "API tokens" }));
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
    const sections = screen.getByRole("navigation", { name: "On this page" });
    expect(within(sections).getByRole("link", { name: "API tokens" })).toHaveAttribute(
      "aria-current",
      "location",
    );
    expect(within(sections).getByRole("link", { name: "Status" })).not.toHaveAttribute(
      "aria-current",
    );
  });
});

describe("language menu", () => {
  it("offers the languages as one-of-several entries", async () => {
    signedIn();
    const user = userEvent.setup();
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: /^Language:/ }));
    const menu = screen.getByRole("menu", { name: "Language" });
    const radios = within(menu).getAllByRole("menuitemradio");
    expect(radios).toHaveLength(8);
    expect(radios.filter((radio) => radio.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(within(menu).getByRole("menuitemradio", { name: "Deutsch" })).toHaveAttribute(
      "lang",
      "de",
    );
  });
});

describe("placement", () => {
  const view = { width: 1000, height: 800 };
  const box = (left: number, top: number, width = 100, height = 40) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  });

  it("opens below the anchor, its left edge on the anchor's, 4 px apart", () => {
    expect(placeMenu(box(100, 10), { width: 200, height: 150 }, view)).toEqual({
      left: 100,
      top: 54,
      maxHeight: 738,
    });
  });

  it("flips to the anchor's right edge near the screen's right side, and upwards near its foot", () => {
    expect(placeMenu(box(850, 10), { width: 200, height: 150 }, view).left).toBe(750);
    const spot = placeMenu(box(100, 700), { width: 200, height: 300 }, view);
    expect(spot.top).toBe(396);
  });

  it("counts an anchor scrolled away or not drawn as gone", () => {
    expect(anchorGone(box(100, 10), view)).toBe(false);
    expect(anchorGone(box(100, -60), view)).toBe(true);
    expect(anchorGone(box(0, 0, 0, 0), view)).toBe(true);
  });
});
