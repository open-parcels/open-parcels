import { readFileSync } from "node:fs";
import { withEmailRules, type Rules } from "open-parcels-rules";
import { fileURLToPath } from "node:url";
import { BUILTIN_CARRIERS } from "../src/engine/builtin-carriers.js";
import { declarativeProvider, readEmailRules } from "../src/engine/declarative.js";
import type { RegisteredProvider } from "../src/engine/registry.js";
import { parseManifest } from "../src/provider/manifest.js";
import { parseRepoManifest } from "../src/provider/repo-manifest.js";
import { CODE_CARRIERS } from "./code-carriers.js";

/** Where `npm run providers` laid out the official providers. */
const LAID_OUT = new URL("../src/carriers/", import.meta.url);

/**
 * The official declarative providers (a manifest and `email-rules.json`, no code), read from their
 * folders as the server reads their installs: every one the repo manifest lists.
 */
const DECLARATIVE_CARRIERS: readonly RegisteredProvider[] = parseRepoManifest(
  JSON.parse(readFileSync(new URL("open-parcels-repo.json", LAID_OUT), "utf8")),
  "open-parcels-providers",
)
  .providers.filter((entry) => entry.kind === "declarative")
  .map((entry) => {
    const folder = new URL(`${entry.folder.slice("providers/".length)}/`, LAID_OUT);
    const manifest = readFileSync(new URL("open-parcels-provider.json", folder), "utf8");
    return declarativeProvider(
      parseManifest(JSON.parse(manifest), `carriers/${entry.id}`),
      readEmailRules(fileURLToPath(folder)),
    );
  });

/** Every official provider: the code ones from their sources, and the declarative ones. */
export const OFFICIAL_CARRIERS: readonly RegisteredProvider[] = [
  ...CODE_CARRIERS,
  ...DECLARATIVE_CARRIERS,
];

/** The demo providers built into the server and the official ones. */
export const ALL_CARRIERS: readonly RegisteredProvider[] = [
  ...BUILTIN_CARRIERS,
  ...OFFICIAL_CARRIERS,
];

/**
 * The shared rules plus every declarative provider's email rules, as one rule set: how an inbox
 * reads, since each of those providers reads only its own senders (no two share a domain) and the
 * shared rules read the rest. For tests that read several shops' emails with one interpreter.
 */
export function withDeclarativeRules(rules: Rules): Rules {
  const own = withEmailRules(
    rules,
    DECLARATIVE_CARRIERS.flatMap((provider) => provider.emailRules ?? []),
  ).mailRules.filter((rule) => rule.kind !== "ignore");
  const mailRules = [...rules.mailRules, ...own].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  return { ...rules, mailRules };
}
