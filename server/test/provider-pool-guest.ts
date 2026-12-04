import { guestMethods, servedProviders } from "../src/sandbox/guest-methods.js";
import { ALL_CARRIERS } from "./official-carriers.js";

/**
 * The guest of the `providers-pool` test project: every provider from its sources (the official
 * ones too, which the server itself serves from their bundles), from one sandbox child, so the
 * carrier suites also pass across the sandbox boundary.
 */
const { find, ids } = servedProviders(ALL_CARRIERS);
export default guestMethods(find, ids);
