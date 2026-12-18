import { describe, expect, it } from "vitest";
import { backtracksBadly, schemaPatterns } from "../../src/provider/pattern-guard.js";

describe("the backtracking guard (AU-1-36)", () => {
  it.each([
    "(a+)+",
    "(\\d*)*",
    "((a+))+",
    "(a|a)*",
    "(?:x(?:y*)z){2,}",
    "^(?:[A-Z]+-)+$",
    "(a{1,3}){5}",
    "(a+?)+",
  ])("refuses %s", (pattern) => {
    expect(backtracksBadly(pattern)).toBe(true);
  });

  it.each([
    "^JJD\\d{18}$",
    "^(?:JJD|JVGL)\\d{10,20}$",
    "(?:-[A-Z]{2})?",
    "(\\d{3})+",
    "[(+*)]+",
    "\\(a+\\)+",
    "^1Z[0-9A-Z]{16}$",
    ".*",
    "\\b(?:(?:[0-9]){14})\\b",
    "(?=[0-9A-Z]{10,39}\\b)(?<code>[A-Z]{2})+",
  ])("lets %s pass", (pattern) => {
    expect(backtracksBadly(pattern)).toBe(false);
  });

  it("finds patterns anywhere in a JSON Schema", () => {
    const schema = {
      type: "object",
      properties: {
        pattern: { type: "string", pattern: "^a$" },
        list: { type: "array", items: [{ pattern: "(b+)+" }] },
      },
      patternProperties: { "^x-": {} },
    };
    expect(schemaPatterns(schema).sort()).toEqual(["(b+)+", "^a$", "^x-"]);
  });
});
