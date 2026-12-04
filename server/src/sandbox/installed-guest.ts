import { guestMethods } from "./guest-methods.js";
import type { GuestMethods } from "./child.js";
import { describeProvider } from "./installed-wire.js";
import { loadBuiltProvider } from "./shared-imports.js";

/**
 * The guest of one installed provider (`docs/registry-and-installs.md`): it loads `provider.mjs`
 * from the folder given as its argument, the only folder of the installation its process may
 * read. Its email rules, if any, are refused: an installed provider's patterns stay in its sandbox.
 */

const provider = await loadBuiltProvider(process.argv[3] ?? "");

const methods: GuestMethods = {
  ...guestMethods(
    (id) => (id === provider.info.id ? Promise.resolve(provider) : undefined),
    () => [provider.info.id],
  ),
  describe: () => Promise.resolve(describeProvider(provider, { emailRules: false })),
};

export default methods;
