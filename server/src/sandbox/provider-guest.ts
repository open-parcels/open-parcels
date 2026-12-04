import { BUILTIN_CARRIERS } from "../engine/builtin-carriers.js";
import { guestMethods, servedProviders } from "./guest-methods.js";

/** The provider guest of `pool` mode: every built-in provider, served from one sandbox child. */
const { find, ids } = servedProviders(BUILTIN_CARRIERS);
export default guestMethods(find, ids);
