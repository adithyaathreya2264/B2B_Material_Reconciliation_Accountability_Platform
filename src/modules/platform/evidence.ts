import { Decimal128 } from "mongodb";
import { decimalString } from "../materials/domain/decimal";
import { reconcileLine } from "../reconciliation/domain/reconcile";
import type { Acknowledgement, Allocation, Challan, Inspection, MaterialLine, Movement, Report } from "./model";
import type { Repository } from "@/infrastructure/db/repositories/platform";
export const bson = (value: string) => Decimal128.fromString(value);
export const scaled = (value: Decimal128): bigint => {
  const [integer, fraction = ""] = value.toString().split(".");
  const negative = integer.startsWith("-");
  const absolute = BigInt(negative ? integer.slice(1) : integer) * 1000n + BigInt(fraction.padEnd(3, "0"));
  return negative ? -absolute : absolute;
};
export function latest<T extends { revision: number }>(rows: T[]): T | undefined {
  return rows.reduce<T | undefined>((a, b) => !a || b.revision > a.revision ? b : a, undefined);
}
function ordered<T extends { aggregateRevision: number; recordedAt: Date; _id: string }>(events: T[]): T[] {
  return events.slice().sort((a, b) => a.aggregateRevision - b.aggregateRevision || a.recordedAt.getTime() - b.recordedAt.getTime() || a._id.localeCompare(b._id));
}
export function foldEvidence(line: MaterialLine, movements: Movement[], acknowledgements: Acknowledgement[], reports: Report[], inspections: Inspection[], allocations: Allocation[]) {
  let dispatched = 0n;
  const receipts = new Map<string, { id: string; accepted: bigint; rejected: bigint; revision: number; tipId: string; receiptDate: string; rejectionReason?: string; reportId?: string }>();
  for (const event of movements.filter(e => e.lineId === line._id)) {
    if (event.kind.startsWith("DISPATCH")) dispatched += scaled(event.qtyDelta);
    else {
      const receipt = receipts.get(event.rootEventId) ?? { id: event.rootEventId, accepted: 0n, rejected: 0n, revision: 0, tipId: event._id, receiptDate: event.eventDate };
      receipt.accepted += scaled(event.acceptedDelta); receipt.rejected += scaled(event.rejectedDelta);
      if (event.revision > receipt.revision) { receipt.revision = event.revision; receipt.tipId = event._id; receipt.receiptDate = event.eventDate; receipt.rejectionReason = event.rejectionReason; }
      receipts.set(event.rootEventId, receipt);
    }
  }
  for (const a of ordered(allocations.filter(a => a.lineId === line._id))) {
    const receipt = receipts.get(a.rootEventId);
    if (receipt) receipt.reportId = a.action === "LINK" ? a.reportGroupId : undefined;
  }
  const effectiveReports = new Map<string, Report>();
  for (const report of reports.filter(r => r.lineId === line._id)) {
    const prior = effectiveReports.get(report.reportGroupId);
    if (!prior || report.revision > prior.revision) effectiveReports.set(report.reportGroupId, report);
  }
  const ack = latest(acknowledgements.filter(a => a.lineId === line._id));
  const effectiveReceipts = [...receipts.values()].sort((a, b) => a.id.localeCompare(b.id)).map(r => ({ ...r, accepted: decimalString(r.accepted, 3), rejected: decimalString(r.rejected, 3) }));
  const reportEvidence = [...effectiveReports.values()].sort((a, b) => a.reportGroupId.localeCompare(b.reportGroupId)).map(r => {
    const inspection = ordered(inspections.filter(i => i.reportGroupId === r.reportGroupId)).at(-1);
    const inspectedReport = inspection && reports.find(prior => prior._id === inspection.reportRevisionId && prior.reportGroupId === r.reportGroupId);
    // A reference/name/note edit does not change the goods counted. Keep the
    // exact inspected revision for attribution while comparing its material basis.
    const sameBasis = inspectedReport && inspectedReport.revisionKind !== "WITHDRAWAL" && r.revisionKind !== "WITHDRAWAL" &&
      scaled(inspectedReport.claimedQty) === scaled(r.claimedQty) && inspectedReport.returnDispatchDate === r.returnDispatchDate;
    return { id: r.reportGroupId, quantity: r.claimedQty.toString(), withdrawn: r.revisionKind === "WITHDRAWAL",
      inspectionComplete: Boolean(sameBasis && inspection?.inspectionState === "COMPLETE"),
      explicitlyDisputed: inspection?.explicitlyDisputed ?? false, revisionId: r._id, revision: r.revision,
      returnDispatchDate: r.returnDispatchDate, returnReference: r.returnReference, declaredRepName: r.declaredRepName,
      inspectionState: inspection?.inspectionState ?? "INCOMPLETE", inspectionStale: Boolean(inspection && !sameBasis), inspectedRevisionId: inspection?.reportRevisionId };
  });
  if (!line.unit) throw new Error("Confirmed line has no unit.");
  const position = reconcileLine({ lineId: line._id, unit: line.unit, dispatched: decimalString(dispatched, 3),
    acknowledged: ack?.acknowledgedQty.toString() ?? null, unitMaterialValue: line.unitValue?.toString() ?? null,
    receipts: effectiveReceipts, reports: reportEvidence });
  return { position, receipts: effectiveReceipts, reports: reportEvidence, acknowledgement: ack ? {
    revisionId: ack._id, revision: ack.revision, quantity: ack.acknowledgedQty.toString(), receiptDate: ack.receiptDate, declaredRepName: ack.declaredRepName } : null,
    dispatchTipId: latest(movements.filter(e => e.lineId === line._id && e.kind.startsWith("DISPATCH")))?._id };
}
export async function loadEvidence(repo: Repository, challan: Challan) {
  // One server-side aggregate reads the scoped histories in the transaction's
  // snapshot; this avoids six serial network round trips without parallel use
  // of a MongoDB transaction session.
  const { lines, movements, acknowledgements, reports, inspections, allocations } = await repo.evidence(challan._id);
  return { lines, movements, acknowledgements, reports, inspections, allocations,
    effective: challan.lifecycle === "DRAFT" || challan.lifecycle === "CANCELLED" ? [] : lines.map(line => ({ line, ...foldEvidence(line, movements, acknowledgements, reports, inspections, allocations) })) };
}
