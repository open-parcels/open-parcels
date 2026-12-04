import type { RegisteredProvider } from "../engine/registry.js";
import type { GuestMethods } from "./child.js";
import { guestMethods } from "./guest-methods.js";
import { describeProvider } from "./installed-wire.js";
import { loadBuiltProvider } from "./shared-imports.js";

/**
 * The guest of the official repository's providers (decision record 0006): one sandbox child for
 * all of them. Its arguments name each provider's install folder
 * (`<data>/installs/providers/<id>/`), the only folders of the installation it may read. A provider is loaded on its first call, so the process
 * holds only those in use; the core describes them all once at start, then starts a fresh child.
 * Their email rules cross as data: the core runs them, as it did while they were built in.
 */

/** The arguments come in pairs: a provider id, then its folder. */
const args = process.argv.slice(3);
const folders = new Map(
  args.flatMap((id, index) => (index % 2 === 0 ? [[id, args[index + 1] ?? ""] as const] : [])),
);
const loaded = new Map<string, Promise<RegisteredProvider>>();

function find(id: string): Promise<RegisteredProvider> | undefined {
  const folder = folders.get(id);
  if (folder === undefined) return undefined;
  let provider = loaded.get(id);
  if (provider === undefined) {
    provider = loadBuiltProvider(folder).then((found) => {
      if (found.info.id !== id)
        throw new Error(`The folder ${id} holds provider ${found.info.id}.`);
      return found;
    });
    // A provider that failed to load is tried again with the next call.
    provider.catch(() => loaded.delete(id));
    loaded.set(id, provider);
  }
  return provider;
}

const methods: GuestMethods = {
  ...guestMethods(find, () => [...folders.keys()]),
  describe: async (args) => {
    const id = String(args);
    const provider = find(id);
    if (provider === undefined) throw new Error(`The sandbox has no provider ${id}.`);
    return describeProvider(await provider, { emailRules: true });
  },
};

export default methods;
