import { z } from "zod";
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

export interface PostcodeOptions {
  /** What a cleaned postcode must look like. Default: 3 to 10 letters, digits, spaces or dashes. */
  readonly pattern?: RegExp;
  /**
   * How the value is cleaned before it is checked: `trim` (default), `none`, `upper` (trimmed,
   * upper case), `compact` (no spaces, upper case) or `spaced` (one space between parts, upper
   * case).
   */
  readonly clean?: "trim" | "none" | "upper" | "compact" | "spaced";
}

const GENERIC_POSTCODE = /^[A-Z0-9 -]{3,10}$/i;

/** Cleaners that change the value's shape; `trim` and `none` keep the pattern in the form's schema. */
const CLEANERS: Readonly<Record<"upper" | "compact" | "spaced", (value: string) => string>> = {
  upper: (value) => value.trim().toUpperCase(),
  compact: (value) => value.replace(/\s+/g, "").toUpperCase(),
  spaced: (value) => value.trim().toUpperCase().replace(/\s+/g, " "),
};

/**
 * The schema of a postcode setting (OP-114): cleaned, then checked. Use it for the connection's
 * `postalCode` field and pass it to `recipientPostcode`, so Home's postcode goes through the
 * same check. The field is always called `postalCode` (OP-115; migration 0051 renamed the rest).
 */
export function postcodeSchema(options: PostcodeOptions = {}): z.ZodType<string, string> {
  const pattern = options.pattern ?? GENERIC_POSTCODE;
  const clean = options.clean ?? "trim";
  if (clean === "none") return z.string().regex(pattern);
  if (clean === "trim") return z.string().trim().regex(pattern);
  return z.string().transform(CLEANERS[clean]).pipe(z.string().regex(pattern));
}
