export type Unit = "PCS" | "KG";
export class DomainError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

// Quantities use thousandths; unit values use ten-thousandths of an INR.
// Arithmetic never passes through Number or floating point.
function scaled(value: string, places: number, maximum: bigint): bigint {
  if (typeof value !== "string" || value.length > 32 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(value)) {
    throw new DomainError("VALIDATION_ERROR", "Use a nonnegative plain decimal string.");
  }
  const [integer, fraction = ""] = value.split(".");
  if (fraction.length > places) throw new DomainError("VALIDATION_ERROR", "Decimal precision exceeded.");
  const result = BigInt(integer) * (10n ** BigInt(places)) + BigInt(fraction.padEnd(places, "0") || "0");
  if (result > maximum) throw new DomainError("VALIDATION_ERROR", "Numeric limit exceeded.");
  return result;
}

export function quantity(value: string, unit: Unit, positive = false): bigint {
  if (unit !== "PCS" && unit !== "KG") throw new DomainError("UNIT_MISMATCH", "Unsupported measurement unit.");
  if (unit === "PCS" && value.includes(".")) throw new DomainError("VALIDATION_ERROR", "PCS requires an integer string.");
  const result = scaled(value, 3, 999999999999n);
  if (positive && result === 0n) throw new DomainError("VALIDATION_ERROR", "Quantity must be positive.");
  return result;
}

export function unitValue(value: string): bigint { return scaled(value, 4, 999999999999n); }

export function decimalString(value: bigint, places: number): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  const scale = 10n ** BigInt(places);
  const fraction = (absolute % scale).toString().padStart(places, "0").replace(/0+$/, "");
  return `${sign}${absolute / scale}${fraction ? `.${fraction}` : ""}`;
}

export function money(quantityScaled: bigint, valueScaled: bigint | null): string | null {
  if (valueScaled === null) return null;
  if (quantityScaled < 0n || valueScaled < 0n) throw new DomainError("VALIDATION_ERROR", "Valuation requires nonnegative values.");
  return moneyFromProduct(quantityScaled * valueScaled);
}
export function moneyFromProduct(exactProduct: bigint): string {
  if (exactProduct < 0n) throw new DomainError("VALIDATION_ERROR", "Valuation requires a nonnegative product.");
  // Exact quantity/value products have seven fractional digits; round only the final sum.
  const paise = (exactProduct + 50000n) / 100000n;
  return `${paise / 100n}.${(paise % 100n).toString().padStart(2, "0")}`;
}
export function knownValuation(rows: readonly { outstanding: string; unit: Unit; unitMaterialValue: string | null }[]) {
  let total = 0n, unvaluedLineCount = 0;
  for (const row of rows) {
    if (row.unitMaterialValue === null) unvaluedLineCount++;
    else total += quantity(row.outstanding, row.unit) * unitValue(row.unitMaterialValue);
  }
  return { knownOutstandingValue: moneyFromProduct(total), unvaluedLineCount, currency: "INR" as const };
}
