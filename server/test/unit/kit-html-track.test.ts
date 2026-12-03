import { describe, expect, it } from "vitest";
import { cleanText, textOf, unescapeHtml } from "../../src/provider/kit/html.js";
import { asTracked, echoRef } from "../../src/provider/kit/track.js";
import { snapshot } from "../fakes/carriers.js";

/* OP-120: the HTML and tracking kits, table by table. */

describe("unescapeHtml", () => {
  it.each([
    ["decimal", "&#65;", "A"],
    ["hexadecimal, either case", "&#x41;&#X42;", "AB"],
    ["named", "&lt;b&gt; &amp; &quot;", '<b> & "'],
    ["accented names", "&ntilde;&Ccedil;", "ñÇ"],
    ["unknown names stay", "&nosuchentity;", "&nosuchentity;"],
    ["Object's own names stay (OP-104)", "&constructor;&toString;", "&constructor;&toString;"],
    ["code point zero stays", "&#0;", "&#0;"],
    ["beyond Unicode stays", "&#x110000;", "&#x110000;"],
  ])("%s", (_name, value, expected) => {
    expect(unescapeHtml(value)).toBe(expected);
  });
});

describe("text of HTML", () => {
  it.each([
    ["whitespace and non-breaking spaces collapse", " a  \n b ", "a b"],
    ["empty stays empty", "   ", ""],
  ])("cleanText: %s", (_name, value, expected) => {
    expect(cleanText(value)).toBe(expected);
  });

  it("textOf drops tags, then unescapes", () => {
    expect(textOf("<p>Out <b>for</b>&nbsp;delivery &amp; more</p>")).toBe(
      "Out for delivery & more",
    );
  });
});

describe("the code as tracked", () => {
  const found = (trackingNumber: string) =>
    snapshot({ carrier: "fakepost", trackingNumber, status: "in_transit", rawStatus: "x" });

  it.each([
    ["the same code", "AB123", null],
    ["the same code spelled differently", "ab-123", null],
    ["an empty echo", " ", null],
    ["the carrier's own number", "99887766", "99887766"],
  ])("%s", (_name, echo, ref) => {
    const filed = asTracked(found(echo), "AB123");
    expect(filed.trackingNumber).toBe("AB123");
    expect(filed.externalRef).toBe(ref);
  });

  it("echoRef keeps only a different number", () => {
    expect(echoRef(null, "AB123")).toBeNull();
    expect(echoRef("AB123", "AB123")).toBeNull();
    expect(echoRef("99887766", "AB123")).toBe("99887766");
  });
});
