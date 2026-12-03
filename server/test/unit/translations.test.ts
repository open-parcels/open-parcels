import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGUAGES } from "../../src/i18n/language.js";
import { text } from "../../src/i18n/text.js";

type Tree = Readonly<Record<string, unknown>>;

const read = (file: string): Tree =>
  JSON.parse(
    readFileSync(new URL(`../../src/i18n/locales/${file}.json`, import.meta.url), "utf8"),
  ) as Tree;

/** Every text by its path, with the values it names. */
function texts(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    if (typeof value !== "string") return texts(value as Tree, `${prefix}${key}.`);
    const values = [...value.matchAll(/\{(\w+)(?=\}|, (?:select|plural|number))/gu)].map(
      (m) => m[1],
    );
    return [`${prefix}${key}: ${[...new Set(values)].sort().join(" ")}`];
  });
}

describe("the server's translations", () => {
  it.each(LANGUAGES)("%s has every text, with the values of the English one", (language) => {
    expect(texts(read(language))).toEqual(texts(read("en")));
  });

  it("write notifications in each language, with its plural forms", () => {
    expect(text("pl", "notifications.digest", { count: 1 })).not.toBe(
      text("pl", "notifications.digest", { count: 5 }).replace("5", "1"),
    );
    for (const language of LANGUAGES) {
      const written = text(language, "notifications.refunded", { shop: "Shop", amount: null });
      expect(written).toContain("Shop");
      expect(written).not.toMatch(/[{}]|none/u);
    }
  });
});
