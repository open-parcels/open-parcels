import { verifyChecksum, type Checksum } from "open-parcels-rules";

export type { Checksum };

/**
 * For `checkTrackingNumber`: whether `number`'s check digit is right, with one of the shared
 * algorithms (`s10`, `mod10`, `mod7`, `mod_37_36`, …). `pattern` cuts the number into the named
 * groups `SerialNumber` and `CheckDigit`; null when it does not fit.
 *
 * @example
 * checkTrackingNumber: (number) =>
 *   checkDigit(number, /^[A-Z]{2}(?<SerialNumber>\d{8})(?<CheckDigit>\d)DE$/u, { name: "s10" }),
 */
export function checkDigit(number: string, pattern: RegExp, checksum: Checksum): boolean | null {
  const groups = pattern.exec(number.replace(/\s+/gu, "").toUpperCase())?.groups;
  const serial = groups?.["SerialNumber"];
  const check = groups?.["CheckDigit"];
  if (serial === undefined || check === undefined) return null;
  return verifyChecksum(checksum, serial, check);
}
