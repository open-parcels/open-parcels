import { z } from "zod";
import { describe, expect, it } from "vitest";
import { InvalidConfigError } from "../../src/provider/errors.js";
import { recipientPostcode } from "../../src/provider/postcode.js";

/* Made-up postcodes. */
const home = { home: { postcode: "1234 ab", country: "NL" } };
const dutch = z
  .string()
  .transform((value) => value.replace(/\s+/g, "").toUpperCase())
  .pipe(z.string().regex(/^[1-9]\d{3}[A-Z]{2}$/));

describe("the recipient's postcode", () => {
  it("is the connection's own, else Home's in the carrier's format", () => {
    expect(recipientPostcode(home, "9999ZZ", "Example", dutch)).toBe("9999ZZ");
    expect(recipientPostcode(home, undefined, "Example", dutch)).toBe("1234AB");
    expect(recipientPostcode(home, " ", "Example")).toBe("1234 ab");
  });

  it("is a settings problem when there is none or Home's does not fit", () => {
    expect(() => recipientPostcode({}, undefined, "Example")).toThrow(InvalidConfigError);
    expect(() =>
      recipientPostcode(
        { home: { postcode: "12345", country: "DE" } },
        undefined,
        "Example",
        dutch,
      ),
    ).toThrow(/does not fit Example/);
  });
});
