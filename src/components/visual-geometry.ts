function scaled(value: string): bigint {
  if (!/^\d+(?:\.\d{1,4})?$/.test(value)) return 0n;
  const [whole, fractional = ""] = value.split(".");
  return BigInt(whole) * 10000n + BigInt(fractional.padEnd(4, "0"));
}
/** Bounded drawing geometry; never used for business calculations or labels. */
export function visualPercent(value: string, basis: string): number {
  const denominator = scaled(basis);
  if (!denominator) return 0;
  const result = scaled(value) * 10000n / denominator;
  return Number(result > 10000n ? 10000n : result) / 100;
}
