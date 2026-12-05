import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { mockApi, renderApp, SIGNED_IN } from "../test/helpers";

// Leaflet needs a real browser.
vi.mock("../map/SharedMap", () => ({ SharedMap: () => null }));

it("opens a list of sections, closes with Escape, and scrolls to the chosen one", async () => {
  const scrolled: string[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    scrolled.push(this.id);
  });
  mockApi({
    "GET /api/v1/session": () => ({ body: SIGNED_IN }),
    "GET /api/v1/parcels": () => ({ body: [] }),
  });
  const user = userEvent.setup();
  renderApp("/");
  const admin = await screen.findByRole("button", { name: "Admin" });
  const shown = vi.spyOn(HTMLElement.prototype, "showPopover");
  await user.click(admin);
  expect(screen.getByRole("link", { name: "Status" })).toBeInTheDocument();
  // In the top layer, so a theme's scrolling nav row cannot clip it.
  const list = screen.getByRole("link", { name: "Status" }).closest("ul");
  expect(list).toHaveAttribute("popover", "manual");
  expect(shown).toHaveBeenCalledTimes(1);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("link", { name: "Status" })).toBeNull();
  expect(admin).toHaveFocus();

  await user.click(admin);
  await user.click(screen.getByRole("link", { name: "API tokens" }));
  expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Status" })).toBeNull();
  await waitFor(() => {
    expect(scrolled).toContain("tokens");
  });
});
