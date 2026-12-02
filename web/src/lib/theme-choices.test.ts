import { afterEach, describe, expect, it } from "vitest";
import { chooseAutomatic, migrateStoredAppearance } from "./theme";
import { applyChoice, currentChoice, themeChoices } from "./theme-choices";

/* Made-up themes: one with both variants, one with a light variant only. */
const THEMES = [
  { id: "default", name: "Open Parcels", light: {}, dark: {} },
  { id: "paper", name: "Paper", light: { bg: "#f5f0e6" }, dark: null },
];

afterEach(() => {
  chooseAutomatic();
  localStorage.clear();
});

describe("the one theme picker", () => {
  it("offers Automatic, then each theme in each of its variants", () => {
    expect(themeChoices(THEMES)).toEqual([
      { value: "automatic", label: "Automatic" },
      { value: "default:light", label: "Open Parcels · Light" },
      { value: "default:dark", label: "Open Parcels · Dark" },
      { value: "paper:light", label: "Paper" },
    ]);
  });

  it("keeps a picked look whatever the device prefers, and Automatic follows it again", () => {
    applyChoice("default:dark");
    expect(localStorage.getItem("open-parcels.mode")).toBe("dark");
    expect(currentChoice("default", "dark", "dark")).toBe("default:dark");
    applyChoice("paper:light");
    expect(localStorage.getItem("open-parcels.theme-id")).toBe("paper");
    expect(localStorage.getItem("open-parcels.mode")).toBe("light");
    applyChoice("automatic");
    expect(localStorage.getItem("open-parcels.theme-id")).toBeNull();
    expect(localStorage.getItem("open-parcels.mode")).toBeNull();
    expect(currentChoice("default", "automatic", "light")).toBe("automatic");
  });

  it("fixes the variant of another theme kept with the old automatic mode", () => {
    localStorage.setItem("open-parcels.theme-id", "paper");
    migrateStoredAppearance();
    // jsdom's device prefers light.
    expect(localStorage.getItem("open-parcels.mode")).toBe("light");
  });
});
