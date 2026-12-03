import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as zod from "zod";
import { register } from "../engine/registry.js";
import * as api from "../provider/api.js";
import type { CarrierProvider } from "../provider/api.js";
import { parseManifest } from "../provider/manifest.js";
import { guestMethods } from "./guest-methods.js";
import type { GuestMethods } from "./child.js";
import { describeProvider } from "./installed-wire.js";

/**
 * The guest of one installed provider (`docs/registry-and-installs.md`): it loads `provider.mjs`
 * from the folder given as its argument, the only folder of the installation its process may
 * read. The provider's imports `open-parcels/provider` and `zod` are this server's own copies, so
 * its errors and schemas are the ones the rest of the guest knows.
 */

const SHARED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "open-parcels/provider": api,
  zod,
};
const SCHEME = "open-parcels-shared:";
const KEY = Symbol.for("open-parcels.shared");

/** An ES module that re-exports a shared module's exports, whatever they are called. */
function sourceOf(name: string): string {
  const lines = [`const m = globalThis[Symbol.for("open-parcels.shared")][${JSON.stringify(name)}];`];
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

const folder = process.argv[3] ?? "";
const manifestFile = path.join(folder, "open-parcels-provider.json");
const manifest = parseManifest(JSON.parse(readFileSync(manifestFile, "utf8")), manifestFile);
const loaded = (await import(pathToFileURL(path.join(folder, "provider.mjs")).href)) as {
  readonly default?: CarrierProvider<unknown, unknown>;
};
if (loaded.default === undefined) throw new Error("provider.mjs has no default export.");
const provider = register(loaded.default, manifest);

const methods: GuestMethods = {
  ...guestMethods([provider]),
  describe: () => Promise.resolve(describeProvider(provider)),
};

export default methods;
