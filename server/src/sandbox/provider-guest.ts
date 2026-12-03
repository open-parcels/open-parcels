import { BUILTIN_CARRIERS } from "../engine/builtin-carriers.js";
import { guestMethods } from "./guest-methods.js";

/** The provider guest of `pool` mode: every built-in provider, served from one sandbox child. */
export default guestMethods(BUILTIN_CARRIERS);
