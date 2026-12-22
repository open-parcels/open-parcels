import { describe, expect, it } from "vitest";
import { configKey } from "../../src/engine/config-key.js";

describe("configKey", () => {
  it("spells settings the same whatever their key order", () => {
    expect(configKey('{"country":"NL","postalCode":"1234 AB"}')).toBe(
      configKey({ postalCode: "1234 AB", country: "NL" }),
    );
    expect(configKey('{"country":"DE"}')).not.toBe(configKey({ country: "NL" }));
  });

  it("keeps unreadable text apart", () => {
    expect(configKey("{nope")).toBe("invalid:{nope");
    expect(configKey(null)).toBe("{}");
  });
});
