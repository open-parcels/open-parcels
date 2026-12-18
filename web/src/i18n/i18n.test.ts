import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uiLocale } from "../lib/locale";
import { build, parse, type Catalog, type Values } from "./catalog";
import { browserLanguage, LANGUAGE_CODES } from "./language";
import en from "./locales/en.json";
import { messageTypes, valueTypes } from "./message-types";

const CATALOGS = import.meta.glob<Catalog>("./locales/*.json", { eager: true, import: "default" });

/** Every text by its path ("shell.nav.parcels"). */
function texts(catalog: Catalog, prefix = ""): [string, string][] {
  return Object.entries(catalog).flatMap(([key, value]): [string, string][] =>
    typeof value === "string" ? [[prefix + key, value]] : texts(value, `${prefix}${key}.`),
  );
}

const ENGLISH = new Map(texts(en));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  localStorage.clear();
});

describe("the catalogs", () => {
  it("are one per language", () => {
    expect(Object.keys(CATALOGS).sort()).toEqual(
      LANGUAGE_CODES.map((code) => `./locales/${code}.json`).sort(),
    );
  });

  it.each(LANGUAGE_CODES)("%s has every text, with the values of the English one", (code) => {
    const own = new Map(texts(CATALOGS[`./locales/${code}.json`] ?? {}));
    expect([...own.keys()]).toEqual([...ENGLISH.keys()]);
    for (const [key, text] of own) {
      expect(text.trim(), key).not.toBe("");
      const names = (of: string): string[] => [...valueTypes(of).keys()].sort();
      expect(names(text), `${key}: ${text}`).toEqual(names(ENGLISH.get(key) ?? ""));
    }
  });

  it("give every plural form its language has", () => {
    for (const code of LANGUAGE_CODES) {
      const forms = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
      for (const [key, text] of texts(CATALOGS[`./locales/${code}.json`] ?? {})) {
        // A text that reads the same for every number has no `one`.
        if (!/\bone \{/u.test(text)) continue;
        // Whole numbers never take "many" in Spanish, French or Italian below a million.
        const used = forms.filter((form) =>
          [0, 1, 2, 3, 5, 12, 22, 100].some((n) => new Intl.PluralRules(code).select(n) === form),
        );
        for (const form of used)
          expect(text, `${code} ${key}`).toMatch(new RegExp(`\\b${form} ?\\{`, "u"));
        expect(() => parse(text, code), key).not.toThrow();
      }
    }
  });

  it("match the generated types (run `npm run l10n`)", () => {
    const squeeze = (source: string): string => source.replaceAll(/[\s;,]|(?<=[:=(]\s*)\|/gu, "");
    const written = readFileSync("src/i18n/messages.generated.ts", "utf8");
    expect(squeeze(written)).toBe(squeeze(messageTypes(en)));
  });
});

describe("a text with values", () => {
  const write = (text: string, values: Values, own: Catalog = {}, locale = "en"): string =>
    (build({ text }, own, locale) as { text: (values: Values) => string }).text(values);

  it("follows its language's plural rules", () => {
    const polish = "{n, plural, one {# paczka} few {# paczki} many {# paczek} other {# paczki}}";
    const count = (n: number): string =>
      write("{n, plural, one {# parcel} other {# parcels}}", { n }, { text: polish }, "pl");
    expect([1, 3, 5, 22].map(count)).toEqual(["1 paczka", "3 paczki", "5 paczek", "22 paczki"]);
  });

  it("chooses `none` for a missing value, and English for a missing text", () => {
    const text = "Version {v}{commit, select, none {} other { ({commit})}}";
    expect(write(text, { v: "1", commit: null })).toBe("Version 1");
    expect(write(text, { v: "1", commit: "abc" }, { text: "" }, "pl")).toBe("Version 1 (abc)");
  });
});

describe("the language", () => {
  it("follows the first supported language the browser asks for", () => {
    expect(browserLanguage(["pt-BR", "de-AT", "en"], "en-US")).toBe("de");
    expect(browserLanguage(["en-US"], "de-DE")).toBe("en");
    expect(browserLanguage([], "fr-CA")).toBe("fr");
    expect(browserLanguage(["pt"], "fi-FI")).toBe("en");
  });

  it("formats in the UI language with the system's region", () => {
    expect(uiLocale("de", "DE")).toBe("de-DE");
    expect(uiLocale("en", "DE")).toBe("en-DE");
    expect(uiLocale("en", undefined)).toBe("en");
  });

  it("uses the chosen language over the browser's", async () => {
    localStorage.setItem("open-parcels.language", "de");
    const { t, LANGUAGE } = await import("./index");
    expect(LANGUAGE).toBe("de");
    expect(t.shell.nav.parcels).toBe("Pakete");
    const { STATUS_LABELS } = await import("../lib/format");
    expect(STATUS_LABELS.delivered).toBe("Zugestellt");
  });
});

/**
 * Keys that appear twice in one object of a catalog file, as "path.key". JSON.parse keeps the
 * last one silently, so a new text can hide an older one of the same name.
 */
function duplicateKeys(source: string): string[] {
  const found: string[] = [];
  const stack: Set<string>[] = [];
  const path: string[] = [];
  let pendingKey: string | null = null;
  const pattern = /"(?:[^"\\]|\\.)*"|[{}[\]:,]/gu;
  let previous = "";
  for (const match of source.matchAll(pattern)) {
    const token = match[0];
    if (token === "{") {
      stack.push(new Set());
      path.push(pendingKey ?? "");
      pendingKey = null;
    } else if (token === "}") {
      stack.pop();
      path.pop();
    } else if (token.startsWith('"') && (previous === "{" || previous === ",")) {
      const key = JSON.parse(token) as string;
      const keys = stack.at(-1);
      if (keys?.has(key) === true) found.push([...path.slice(1), key].join("."));
      keys?.add(key);
      pendingKey = key;
    }
    previous = token;
  }
  return found;
}

// The tests run from the web folder (import.meta.url is not a file URL under jsdom).
const LOCALES_DIR = path.resolve("src/i18n/locales");

describe("catalog files", () => {
  it("have no key twice in one object", () => {
    for (const code of LANGUAGE_CODES) {
      const source = readFileSync(`${LOCALES_DIR}/${code}.json`, "utf8");
      expect(duplicateKeys(source), code).toEqual([]);
    }
    expect(duplicateKeys('{"a": {"b": "1", "b": "2"}}')).toEqual(["a.b"]);
  });
});
