import { decimalString, DomainError, money, quantity, unitValue, type Unit } from "../../materials/domain/decimal";

export interface Receipt {
  id: string;
  accepted: string;
  rejected: string;
  reportId?: string;
}
export interface ReturnReport {
  id: string;
  quantity: string;
  withdrawn?: boolean;
  inspectionComplete?: boolean;
  explicitlyDisputed?: boolean;
}
export interface LineEvidence {
  lineId: string;
  unit: Unit;
  dispatched: string;
  acknowledged: string | null;
  unitMaterialValue: string | null;
  receipts: readonly Receipt[];
  reports: readonly ReturnReport[];
}
type ReturnState = "WITHDRAWN" | "DISPUTED" | "MATCHED" | "PARTIALLY_MATCHED" | "AWAITING_RECEIPT";
type Conflict = { fingerprint: string; family: string; quantity: string; estimatedValue: string | null };

// Receives effective current evidence. Persistence adapters must resolve immutable
// revision chains and current inspection basis before calling this pure function.
export function reconcileLine(evidence: LineEvidence) {
  const { unit } = evidence;
  const dispatched = quantity(evidence.dispatched, unit, true);
  const acknowledged = evidence.acknowledged === null ? null : quantity(evidence.acknowledged, unit);
  const value = evidence.unitMaterialValue === null ? null : unitValue(evidence.unitMaterialValue);
  const receipts = new Set<string>();
  const reports = new Map<string, { report: ReturnReport; claimed: bigint; allocated: bigint }>();
  for (const report of evidence.reports) {
    if (reports.has(report.id)) throw new DomainError("CONFLICT", "Duplicate effective return report.");
    const claimed = quantity(report.quantity, unit, !report.withdrawn);
    if (report.withdrawn && claimed !== 0n) throw new DomainError("CONFLICT", "Withdrawn report must have zero effective quantity.");
    reports.set(report.id, { report, claimed, allocated: 0n });
  }
  let accepted = 0n;
  let rejected = 0n;
  let unmatched = 0n;
  const conflicts: Conflict[] = [];
  const addConflict = (subject: string, family: string, amount: bigint) => {
    const absolute = amount < 0n ? -amount : amount;
    conflicts.push({ fingerprint: `${evidence.lineId}:${family}:${subject}`, family,
      quantity: decimalString(absolute, 3), estimatedValue: money(absolute, value) });
  };
  for (const receipt of evidence.receipts) {
    if (receipts.has(receipt.id)) throw new DomainError("ALLOCATION_CONFLICT", "Receipt root appears more than once.");
    receipts.add(receipt.id);
    const a = quantity(receipt.accepted, unit);
    const r = quantity(receipt.rejected, unit);
    accepted += a;
    rejected += r;
    if (receipt.reportId) {
      const entry = reports.get(receipt.reportId);
      if (!entry || entry.report.withdrawn || a + r === 0n) {
        throw new DomainError("ALLOCATION_CONFLICT", "Allocation requires an active report and positive effective receipt.");
      }
      entry.allocated += a + r;
    } else if (a + r > 0n) {
      unmatched += a + r;
      addConflict(receipt.id, "UNMATCHED_RECEIPT", a + r);
    }
  }
  const outstanding = dispatched - accepted - rejected;
  if (outstanding < 0n) throw new DomainError("OVER_RETURN", "Confirmed physical receipts exceed dispatch.");
  if (acknowledged !== null && acknowledged !== dispatched) addConflict("ack", "ACK_MISMATCH", acknowledged - dispatched);
  let claimedTotal = 0n;
  let pending = 0n;
  const returnStates = [...reports.values()].sort((a, b) => a.report.id.localeCompare(b.report.id)).map(({ report, claimed, allocated }) => {
    claimedTotal += claimed;
    const difference = claimed - allocated;
    let status: ReturnState;
    if (report.withdrawn) status = "WITHDRAWN";
    else if (difference < 0n) status = "DISPUTED";
    else if (difference === 0n) status = "MATCHED";
    else if (report.inspectionComplete || report.explicitlyDisputed) status = "DISPUTED";
    else status = allocated > 0n ? "PARTIALLY_MATCHED" : "AWAITING_RECEIPT";
    if (status === "DISPUTED") addConflict(report.id, "RETURN_MISMATCH", difference);
    else if (difference > 0n) pending += difference;
    return { reportId: report.id, status, reported: decimalString(claimed, 3),
      allocated: decimalString(allocated, 3), difference: decimalString(difference, 3) };
  });
  if (claimedTotal > dispatched) addConflict("claims", "OVER_RETURN_CLAIM", claimedTotal - dispatched);
  const inconsistent = acknowledged !== null && claimedTotal > acknowledged;
  if (inconsistent) addConflict("claims", "AGGREGATE_INCONSISTENCY", claimedTotal - acknowledged);
  const workshopRemaining = acknowledged === null || inconsistent ? null : acknowledged - claimedTotal;
  return {
    lineId: evidence.lineId, unit,
    dispatched: decimalString(dispatched, 3), accepted: decimalString(accepted, 3), rejected: decimalString(rejected, 3),
    outstanding: decimalString(outstanding, 3), outstandingValue: money(outstanding, value),
    acknowledged: evidence.acknowledged, claimed: decimalString(claimedTotal, 3),
    workshopPositionState: acknowledged === null ? "UNKNOWN" : inconsistent ? "INCONSISTENT" : "KNOWN",
    workshopRemaining: workshopRemaining === null ? null : decimalString(workshopRemaining, 3),
    pending: decimalString(pending, 3), unmatched: decimalString(unmatched, 3), returnStates, conflicts: conflicts.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint)),
    // Conflicts may overlap; consumers must not sum their values into exposure.
    canClose: outstanding === 0n && acknowledged === dispatched && unmatched === 0n &&
      returnStates.every((r) => r.status === "MATCHED" || r.status === "WITHDRAWN") && conflicts.length === 0,
  };
}
