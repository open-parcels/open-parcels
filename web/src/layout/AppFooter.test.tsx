// The footer's two appearance pickers: the theme, and its design (Automatic, Light or Dark).
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setMode, setTheme } from "../lib/theme";
import { mockApi, renderApp, SIGNED_IN } from "../test/helpers";
import { setServerSounds, soundsOn } from "../toasts/sounds";

const tokens = { font: "serif", mono: "monospace", radius: "4px", space: "16px" };
const THEMES = [
  {
    id: "default",
    name: "Open Parcels",
    tokens,
    light: { bg: "#eef2f9" },
    dark: { bg: "#0f172a" },
  },
  { id: "paper", name: "Paper", tokens, light: { bg: "#f5f0e6" }, dark: null },
].map((theme) => ({
  description: null,
  fonts: [],
  css: null,
  logo: null,
  icon: null,
  preview: null,
  ...theme,
}));

afterEach(() => {
  act(() => {
    setTheme("default");
    setMode("automatic");
  });
});

async function footer(): Promise<HTMLElement> {
  mockApi({
    "GET /api/v1/session": () => ({ body: SIGNED_IN }),
    "GET /api/v1/parcels": () => ({ body: [] }),
    "GET /api/v1/themes": () => ({ body: THEMES }),
  });
  renderApp();
  const element = await screen.findByRole("contentinfo");
  await within(element).findByRole("option", { name: "Paper" });
  return element;
}

describe("the footer's sound switch (#44)", () => {
  it("mutes this browser", async () => {
    const element = await footer();
    const user = userEvent.setup();
    const box = within(element).getByRole("checkbox", { name: "Sounds" });
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
    expect(soundsOn()).toBe(false);
    await user.click(box);
    expect(soundsOn()).toBe(true);
  });

  it("is locked while the server has sounds off", async () => {
    mockApi({
      "GET /api/v1/session": () => ({ body: { ...SIGNED_IN, sounds: false } }),
      "GET /api/v1/parcels": () => ({ body: [] }),
      "GET /api/v1/themes": () => ({ body: THEMES }),
    });
    renderApp();
    const box = await screen.findByRole("checkbox", { name: "Sounds" });
    await waitFor(() => {
      expect(box).toBeDisabled();
    });
    expect(box).not.toBeChecked();
    expect(soundsOn()).toBe(false);
    setServerSounds(true);
  });
});

describe("the footer's theme pickers", () => {
  it("offers each theme once and the design apart from it", async () => {
    const element = await footer();
    const theme = within(element).getByRole("combobox", { name: "Theme" });
    const design = within(element).getByRole("combobox", { name: "Design" });
    expect(
      within(theme)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Open Parcels", "Paper"]);
    expect(
      within(design)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Automatic", "Light", "Dark"]);
    expect(theme).toHaveValue("default");
    expect(design).toHaveValue("automatic");
    const user = userEvent.setup();
    await user.selectOptions(design, "dark");
    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-mode", "dark");
    });
  });

  it("locks the design of a theme with one variant", async () => {
    const element = await footer();
    const user = userEvent.setup();
    await user.selectOptions(within(element).getByRole("combobox", { name: "Theme" }), "paper");
    const design = within(element).getByRole("combobox", { name: "Design" });
    await waitFor(() => {
      expect(design).toBeDisabled();
    });
    expect(design).toHaveValue("light");
    expect(document.documentElement.style.getPropertyValue("--bg")).toBe("#f5f0e6");
  });

  it("leaves the header without a theme picker or the admin's role", async () => {
    await footer();
    const header = screen.getByRole("banner");
    expect(within(header).queryByRole("combobox")).toBeNull();
    expect(within(header).queryByText("Admin", { selector: ".badge" })).toBeNull();
    expect(within(header).getByRole("button", { name: "Log out" })).toBeInTheDocument();
  });
});

vi.mock("../map/SharedMap", () => ({ SharedMap: () => null }));
