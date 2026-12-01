import { decimalString, quantity } from "@/modules/materials/domain/decimal";
import type { ChallanDetail } from "@/modules/platform/queries";
export function ReceiptPreview({ line, values, original }: { line: ChallanDetail["lines"][number]; values: Record<string, string>; original?: { accepted: string; rejected: string; reportId?: string } }) {
  let total: bigint | null = null, remaining = 0n;
  if (!line.unit || !line.position) return null;
  const unit = line.unit, reportId = original?.reportId ?? values.reportLineId, report = line.reports?.find(r => r.id === reportId);
  let projectedDifference: bigint | null = null;
  try {
    const accepted = quantity(values[original ? "correctedAcceptedQuantity" : "acceptedQuantity"] || "0", unit), rejected = quantity(values[original ? "correctedRejectedQuantity" : "rejectedQuantity"] || "0", unit);
    const prior = original ? quantity(original.accepted, unit) + quantity(original.rejected, unit) : 0n;
    remaining = quantity(line.position.outstanding, unit) + prior - accepted - rejected;
    total = accepted + rejected;
    if (report) {
      const allocated = (line.receipts ?? []).filter(r => r.reportId === report.id).reduce((sum, r) => sum + quantity(r.accepted, unit) + quantity(r.rejected, unit), 0n);
      projectedDifference = quantity(report.quantity, unit) - (allocated - prior + total);
    }
  } catch { /* Invalid user input has no preview. Server validation remains authoritative. */ }
  if (total === null) return <p>Enter a valid {unit === "PCS" ? "whole-piece count" : "KG quantity with up to 3 decimals"} to preview the receipt.</p>;
  return <><strong>Receipt preview</strong><p>Physical receipt: {decimalString(total, 3)} {unit}. Resulting outstanding: {decimalString(remaining, 3)} {unit}.</p>{remaining < 0n && <p className="error-text">This exceeds the available confirmed balance.</p>}{report && projectedDifference !== null && <p>Selected report: {report.quantity} {unit}; recorded report revision {report.revision}. Projected report minus allocated receipts: {decimalString(projectedDifference, 3)} {unit}, including earlier allocations and this {original ? "correction" : "receipt"}. {projectedDifference > 0n ? "A shortfall remains subject to inspection." : projectedDifference < 0n ? "Allocated receipts exceed the reported quantity." : "Quantities agree; independent evidence and inspection rules still apply."}</p>}<small>Advisory preview. The server checks the current balance before recording.</small></>;
}
export function DispatchPreview({ line, value }: { line: ChallanDetail["lines"][number]; value: string }) {
  let remaining: bigint | null = null;
  if (!line.unit || !line.position) return null;
  try { remaining = quantity(line.position.outstanding, line.unit) + quantity(value, line.unit, true) - quantity(line.position.dispatched, line.unit); } catch { /* Preserve invalid input for correction. */ }
  return <p>{remaining === null ? "Enter a positive quantity with valid unit precision to preview the correction." : `Proposed physical outstanding: ${decimalString(remaining, 3)} ${line.unit}.${remaining < 0n ? " This is below the quantity already physically received." : ""}`} Advisory preview; the current server balance is checked before recording.</p>;
}
