/** Units carriers send, converted the one way snapshots carry them (OP-114). */

/** Kilograms per unit. */
const KG_PER: Readonly<Record<WeightUnit, number>> = {
  g: 0.001,
  kg: 1,
  lb: 0.453_592_37,
  oz: 0.028_349_523_125,
};

export type WeightUnit = "g" | "kg" | "lb" | "oz";

export interface WeightOptions {
  /** Round to this many decimals of a kilogram. Default: not rounded. */
  readonly digits?: number;
  /** A weight of zero or less gives null (carriers send 0 for "not weighed"). Default true. */
  readonly positive?: boolean;
}

/** A weight in kilograms, as `ParcelSnapshot.weightKg` carries it; null when there is none. */
export function weightKg(
  value: number | null | undefined,
  unit: WeightUnit,
  options: WeightOptions = {},
): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  if (options.positive !== false && value <= 0) {
    return null;
  }
  const kg = unit === "g" ? value / 1000 : unit === "kg" ? value : value * KG_PER[unit];
  if (options.digits === undefined) {
    return kg;
  }
  const scale = 10 ** options.digits;
  return Math.round(kg * scale) / scale;
}
