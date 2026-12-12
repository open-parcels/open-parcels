import { verifyChecksum, type Checksum } from "open-parcels-rules";

export type { Checksum };

/** One number format with a check digit, for {@link checkDigits}. */
export interface CheckDigitFormat {
  /** Cuts the normalised number into the named groups `SerialNumber` and `CheckDigit`. */
  readonly pattern: RegExp;
  /** One of the shared algorithms (`s10`, `mod10`, `mod7`, `mod_37_36`, `luhn`, …). */
  readonly checksum: Checksum;
  /** Digits the carrier puts before the serial when it computes the check digit. */
  readonly prepend?: { readonly when: RegExp; readonly digits: string };
}

function normalised(number: string): string {
  return number.replace(/\s+/gu, "").toUpperCase();
}

/**
 * For `checkTrackingNumber`: whether `number`'s check digit is right in this format; null when
 * the format does not fit.
 *
 * @example
 * checkDigit(number, { pattern: /^[A-Z]{2}(?<SerialNumber>\d{8})(?<CheckDigit>\d)DE$/u,
 *   checksum: { name: "s10", weightings: [8, 6, 4, 2, 3, 5, 9, 7], modulo: 11 } })
 */
export function checkDigit(number: string, format: CheckDigitFormat): boolean | null {
  const groups = format.pattern.exec(normalised(number))?.groups;
  let serial = groups?.["SerialNumber"];
  const check = groups?.["CheckDigit"];
  if (serial === undefined || check === undefined) return null;
  if (format.prepend?.when.test(serial) === true) serial = format.prepend.digits + serial;
  return verifyChecksum(format.checksum, serial, check);
}

/**
 * A whole `checkTrackingNumber` for a carrier whose formats have check digits: true when the
 * number fits one of them and its check digit is right, false when it fits only with a wrong one,
 * null when it fits none (a format without a check digit, which the manifest's `accepts` took).
 */
export function checkDigits(number: string, formats: readonly CheckDigitFormat[]): boolean | null {
  let fitted = false;
  for (const format of formats) {
    const answer = checkDigit(number, format);
    if (answer === true) return true;
    if (answer === false) fitted = true;
  }
  return fitted ? false : null;
}
