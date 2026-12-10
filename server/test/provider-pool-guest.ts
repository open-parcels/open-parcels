import { guestMethods, servedProviders } from "../src/sandbox/guest-methods.js";
import { BUILTIN_CARRIERS } from "../src/engine/builtin-carriers.js";
import { CODE_CARRIERS } from "./code-carriers.js";

/**
 * The guest of the `providers-pool` test project: every provider from its sources (the official
 * ones too, which the server itself serves from their bundles), from one sandbox child, so the
 * carrier suites also pass across the sandbox boundary. Declarative providers never run in a
 * sandbox: the core reads their rules.
 */
const { find, ids } = servedProviders([...BUILTIN_CARRIERS, ...CODE_CARRIERS]);
export default guestMethods(find, ids);
