import { decimalString, quantity } from "@/modules/materials/domain/decimal";
import type { ChallanDetail } from "@/modules/platform/queries";
export function ReceiptPreview({ line, values, original }: { line: ChallanDetail["lines"][number]; values: Record<string, string>; original?: { accepted: string; rejected: string } }) {
  let total: bigint | null = null, remaining = 0n;
  if (!line.unit || !line.position) return null;
  const unit = line.unit, report = line.reports?.find(r => r.id === values.reportLineId);
  try {
    const accepted = quantity(values[original ? "correctedAcceptedQuantity" : "acceptedQuantity"] || "0", unit), rejected = quantity(values[original ? "correctedRejectedQuantity" : "rejectedQuantity"] || "0", unit);
    const prior = original ? quantity(original.accepted, unit) + quantity(original.rejected, unit) : 0n;
    remaining = quantity(line.position.outstanding, unit) + prior - accepted - rejected;
    total = accepted + rejected;
  } catch { /* Invalid user input has no preview. Server validation remains authoritative. */ }
  if (total === null) return <p>Enter a valid {unit === "PCS" ? "whole-piece count" : "KG quantity with up to 3 decimals"} to preview the receipt.</p>;
  return <><strong>Receipt preview</strong><p>Physical receipt: {decimalString(total, 3)} {unit}. Resulting outstanding: {decimalString(remaining, 3)} {unit}.</p>{remaining < 0n && <p className="error-text">This exceeds the available confirmed balance.</p>}{report && <p>Selected report: {report.quantity} {unit}; recorded report revision {report.revision}. Difference is assessed after allocation and inspection.</p>}<small>Advisory preview. The server checks the current balance before recording.</small></>;
}
export function DispatchPreview({ line, value }: { line: ChallanDetail["lines"][number]; value: string }) {
  let remaining: bigint | null = null;
  if (!line.unit || !line.position) return null;
  try { remaining = quantity(line.position.outstanding, line.unit) + quantity(value, line.unit, true) - quantity(line.position.dispatched, line.unit); } catch { /* Preserve invalid input for correction. */ }
  return <p>{remaining === null ? "Enter a positive quantity with valid unit precision to preview the correction." : `Proposed physical outstanding: ${decimalString(remaining, 3)} ${line.unit}.${remaining < 0n ? " This is below the quantity already physically received." : ""}`} Advisory preview; the current server balance is checked before recording.</p>;
}
