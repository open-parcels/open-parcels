import type { z } from "zod";
import type { HomePostcode } from "./api.js";
import { InvalidConfigError } from "./errors.js";

/**
 * The recipient's postcode for a carrier that looks parcels up by it: the connection's own (set
 * for parcels going elsewhere), else the owner's Home postcode (`home_postcode` in the manifest).
 * Home's goes through `format` (the same check and clean-up as the connection's field). Neither:
 * a settings problem, never "not found".
 */
export function recipientPostcode(
  context: { readonly home?: HomePostcode | null },
  own: string | undefined,
  carrier: string,
  format?: z.ZodType<string, string>,
): string {
  if (own !== undefined && own.trim() !== "") return own;
  const home = context.home?.postcode;
  if (home === undefined) {
    throw new InvalidConfigError(
      `${carrier}'s tracking needs the recipient's postcode: set it on the connection, or Home's in Settings.`,
      "postcode_missing",
    );
  }
  if (format === undefined) return home;
  const parsed = format.safeParse(home);
  if (!parsed.success) {
    throw new InvalidConfigError(
      `Home's postcode does not fit ${carrier}: set the recipient's postcode on the connection.`,
      "postcode_unsuitable",
    );
  }
  return parsed.data;
}
