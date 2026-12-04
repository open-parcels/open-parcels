import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as zod from "zod";
import { register, type RegisteredProvider } from "../engine/registry.js";
import * as api from "../provider/api.js";
import type { CarrierProvider } from "../provider/api.js";
import { parseManifest } from "../provider/manifest.js";

/**
 * What a guest that loads built providers (`provider.mjs`) shares with them: their imports
 * `open-parcels/provider` and `zod` are this server's own copies, so their errors and schemas are
 * the ones the rest of the guest knows. Importing this module installs the resolver hooks.
 */

const SHARED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "open-parcels/provider": api,
  zod,
};
const SCHEME = "open-parcels-shared:";
const KEY = Symbol.for("open-parcels.shared");

/** An ES module that re-exports a shared module's exports, whatever they are called. */
function sourceOf(name: string): string {
  const lines = [
    `const m = globalThis[Symbol.for("open-parcels.shared")][${JSON.stringify(name)}];`,
  ];
  for (const [index, key] of Object.keys(SHARED[name] ?? {}).entries()) {
    const local = `_${String(index)}`;
    lines.push(`const ${local} = m[${JSON.stringify(key)}]; export { ${local} as ${key} };`);
  }
  return lines.join("\n");
}

Object.defineProperty(globalThis, KEY, { value: SHARED });
registerHooks({
  resolve: (specifier, context, next) =>
    Object.hasOwn(SHARED, specifier)
      ? { url: `${SCHEME}${specifier}`, shortCircuit: true }
      : next(specifier, context),
  load: (url, context, next) =>
    url.startsWith(SCHEME)
      ? { format: "module", source: sourceOf(url.slice(SCHEME.length)), shortCircuit: true }
      : next(url, context),
});

/** Loads the built provider in `folder` and registers it with the manifest next to it. */
export async function loadBuiltProvider(folder: string): Promise<RegisteredProvider> {
  const manifestFile = path.join(folder, "open-parcels-provider.json");
  const manifest = parseManifest(JSON.parse(readFileSync(manifestFile, "utf8")), manifestFile);
  const loaded = (await import(pathToFileURL(path.join(folder, "provider.mjs")).href)) as {
    readonly default?: CarrierProvider;
  };
  if (loaded.default === undefined) throw new Error("provider.mjs has no default export.");
  return register(loaded.default, manifest);
}
