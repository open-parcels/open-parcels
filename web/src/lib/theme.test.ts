import { afterEach, describe, expect, it, vi } from "vitest";
import { migrateStoredAppearance, setMode, setTheme } from "./theme";

describe("appearance with browser storage blocked (AU-2-2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts and changes without throwing", () => {
    const blocked = (): never => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
    expect(() => {
      migrateStoredAppearance();
      setTheme("default");
      setMode("dark");
    }).not.toThrow();
  });
});
