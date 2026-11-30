import type { Repository } from "@/infrastructure/db/repositories/platform";
import type { Challan } from "./model";
import { loadEvidence } from "./evidence";
import { requireState as guard } from "./errors";
import { businessToday } from "./validation";
import { draftIssues } from "./draft-review";
import { getApplicationOrigin } from "@/infrastructure/config";
import { knownValuation } from "../materials/domain/decimal";
import { numbering } from "./policy";

export async function challanDetail(repo: Repository, id: string) {
  const c = await repo.one("challans", { _id: id });
  guard(c, "RECORD_UNAVAILABLE", "Challan unavailable.", 404);
  const evidence = await loadEvidence(repo, c);
  const workshop = c.workshopId ? await repo.one("workshops", { _id: c.workshopId }) : null;
  const org = await repo.one("organizations", { _id: c.orgId });
  const discrepancies = await repo.find("discrepancies", { challanId: id });
  const grants = await repo.find("workshop_access_grants", { challanId: id });
  const audit = await repo.find("audit_events", { challanId: id });
  const discrepancyEvents = await repo.find("discrepancy_events", { challanId: id });
  const validationIssues = c.lifecycle === "DRAFT" ? draftIssues(c, evidence.lines, workshop?.status === "ACTIVE") : [];
  const warnings: { message: string; challanId: string }[] = [];
  if (c.lifecycle === "DRAFT" && c.reference && c.challanDate) {
    const current = numbering(c.reference, c.challanDate);
    for (const other of await repo.find("challans")) {
      if (other._id === c._id || other.lifecycle === "CANCELLED" || !other.reference || !other.challanDate) continue;
      const context = numbering(other.reference, other.challanDate);
      if (context.referenceNumber === current.referenceNumber && context.fiscalYear === current.fiscalYear) warnings.push({ message: "Another challan uses this reference in the same financial year. Only one can be confirmed.", challanId: other._id });
    }
  }
  const canClose = c.lifecycle === "ACTIVE" && evidence.effective.length > 0 && evidence.effective.every(e => e.position.canClose) && discrepancies.every(d => d.condition === "CLEARED");
  const allowedActions = c.lifecycle === "DRAFT" ? ["EDIT_DRAFT", "CANCEL_DRAFT", ...validationIssues.length ? [] : ["CONFIRM_DISPATCH"]] : c.lifecycle === "ACTIVE" ? ["RECORD_RECEIPT", "INSPECT_RETURN", "ALLOCATE_RECEIPT", "CORRECT_RECEIPT", "CORRECT_DISPATCH", "INVESTIGATE", "ISSUE_LINK", "REVOKE_LINK", "CORRECT_METADATA", ...canClose ? ["CLOSE"] : []] : c.lifecycle === "CLOSED" ? ["REOPEN_FOR_REVIEW", "CORRECT_RECEIPT", "CORRECT_DISPATCH", "CORRECT_METADATA", "REVOKE_LINK", "ADD_INVESTIGATION_NOTE"] : [];
  return { ...c, revision: String(c.revision), challanId: c._id, currency: "INR", allowedActions, appUrl: `${getApplicationOrigin()}/challans/${c._id}`, validationIssues, warnings, workshopName: workshop?.name ?? "Not selected", organizationName: org?.name ?? "Manufacturer",
    lines: evidence.lines.sort((a, b) => a.lineIndex - b.lineIndex).map(line => {
      const e = evidence.effective.find(e => e.line._id === line._id);
      return { lineId: line._id, materialName: line.itemName, materialCode: line.itemCode, quantity: line.dispatchedQty?.toString() ?? null, unit: line.unit, category: line.materialCategory, unitMaterialValue: line.unitValue?.toString() ?? null, processingInstructions: line.processingInstructions, notes: line.notes,
        position: e?.position, receipts: e?.receipts.map(r => ({ ...r, revision: String(r.revision) })), reports: e?.reports.map(r => ({ ...r, revision: String(r.revision) })), acknowledgement: e?.acknowledgement ? { ...e.acknowledgement, revision: String(e.acknowledgement.revision) } : null, dispatchTipId: e?.dispatchTipId };
    }),
    discrepancies, discrepancyEvents,
    grants: grants.map(g => ({ grantId: g._id, expiresAt: g.expiresAt.toISOString(), revoked: Boolean(g.revokedAt), expired: g.expiresAt <= new Date() })),
    timeline: audit.sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime()),
    movementHistory: evidence.movements.map(e => ({ ...e, revision: String(e.revision), qtyDelta: e.qtyDelta.toString(), acceptedDelta: e.acceptedDelta.toString(), rejectedDelta: e.rejectedDelta.toString() })),
    acknowledgementHistory: evidence.acknowledgements.map(e => ({ ...e, revision: String(e.revision), acknowledgedQty: e.acknowledgedQty.toString() })),
    reportHistory: evidence.reports.map(e => ({ ...e, revision: String(e.revision), claimedQty: e.claimedQty.toString() })),
    inspectionHistory: evidence.inspections, allocationHistory: evidence.allocations,
  };
}
export type ChallanDetail = Awaited<ReturnType<typeof challanDetail>>;
export function portalDetail(detail: ChallanDetail, allowedOps: readonly string[] = ["READ", "ACKNOWLEDGE", "REPORT_RETURN"]) {
  return {
    challanId: detail.challanId, reference: detail.reference, workshopName: detail.workshopName, organizationName: detail.organizationName,
    dispatchDate: detail.dispatchDate, lifecycle: detail.lifecycle, revision: detail.revision,
    allowedActions: detail.lifecycle === "ACTIVE" ? [...allowedOps.includes("ACKNOWLEDGE") ? ["ACKNOWLEDGE"] : [], ...allowedOps.includes("REPORT_RETURN") ? ["REPORT_RETURN"] : []] : [],
    lines: detail.lines.map(l => ({ lineId: l.lineId, materialName: l.materialName, unit: l.unit, dispatched: l.position?.dispatched ?? l.quantity,
      acknowledgement: l.acknowledgement, receipts: l.receipts?.map(r => ({ id: r.id, accepted: r.accepted, rejected: r.rejected, reportId: r.reportId, receiptDate: r.receiptDate })),
      reports: l.reports, returnStates: l.position?.returnStates,
    })),
    submissions: [
      ...detail.acknowledgementHistory.map(a => ({ submissionId: a._id, kind: "ACKNOWLEDGEMENT", lineId: a.lineId, quantity: a.acknowledgedQty, submittedByName: a.declaredRepName, recordedAt: a.recordedAt, eventDate: a.receiptDate, reason: a.reason, revisionKind: a.revisionKind })),
      ...detail.reportHistory.map(r => ({ submissionId: r.submissionId, kind: "RETURN_REPORT", lineId: r.lineId, quantity: r.claimedQty, submittedByName: r.declaredRepName, recordedAt: r.recordedAt, eventDate: r.returnDispatchDate, reason: r.reason, revisionKind: r.revisionKind })),
    ].sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime()),
  };
}
export type PortalDetail = ReturnType<typeof portalDetail>;
export async function challanRegister(repo: Repository) {
  const challans = await repo.find("challans"), lines = await repo.find("challan_lines"), positions = await repo.find("challan_line_positions"), discrepancies = await repo.find("discrepancies");
  return challans.map(c => ({ ...c, revision: String(c.revision),
    materials: lines.filter(l => l.challanId === c._id).sort((a, b) => a.lineIndex - b.lineIndex).map(l => {
      const p = positions.find(p => p._id === l._id);
      return { lineId: l._id, name: l.itemName, unit: l.unit, dispatched: p?.dispatchedTotal.toString() ?? l.dispatchedQty?.toString() ?? null,
        accepted: p?.acceptedTotal.toString() ?? null, rejected: p?.rejectedTotal.toString() ?? null, outstanding: p?.outstandingTotal.toString() ?? null, acknowledged: p?.workshopAckQty?.toString() ?? null, category: l.materialCategory };
    }), openDiscrepancyCount: discrepancies.filter(d => d.challanId === c._id && d.condition !== "CLEARED").length,
  }));
}
export type RegisterRow = Awaited<ReturnType<typeof challanRegister>>[number];
export async function outstanding(repo: Repository) {
  const challans = await repo.find("challans", { lifecycle: "ACTIVE" });
  const workshops = await repo.find("workshops");
  const rows = [];
  for (const c of challans) {
    const evidence = await loadEvidence(repo, c);
    for (const e of evidence.effective) if (e.position.outstanding !== "0") rows.push({ ...e.position, challanId: c._id, reference: c.reference,
      workshopId: c.workshopId, workshopName: workshops.find(w => w._id === c.workshopId)?.name ?? "Workshop", materialName: e.line.itemName, unitMaterialValue: e.line.unitValue?.toString() ?? null, currency: "INR", appUrl: `${getApplicationOrigin()}/challans/${c._id}`, dispatchDate: c.dispatchDate, expectedReturnDate: c.expectedReturnDate });
  }
  return rows;
}
export async function workshopSummaries(repo: Repository) {
  const workshops = await repo.find("workshops"), challans = await repo.find("challans"), discrepancies = await repo.find("discrepancies"), positions = await outstanding(repo);
  return workshops.map(w => ({ ...w, revision: String(w.revision), ...knownValuation(positions.filter(p => p.workshopId === w._id)),
    activeChallanCount: challans.filter(c => c.workshopId === w._id && c.lifecycle === "ACTIVE").length,
    openDiscrepancyCount: discrepancies.filter(d => d.workshopId === w._id && d.condition !== "CLEARED").length,
  }));
}
export function deadlineRows(c: Pick<Challan, "_id" | "reference" | "workshopId" | "dispatchSource" | "expectedReturnDate">, lines: { _id: string; itemName: string | null; materialCategory: string }[]) {
  const today = businessToday();
  return lines.flatMap(line => [{ challanId: c._id, reference: c.reference, workshopId: c.workshopId, lineId: line._id, materialName: line.itemName, kind: "STATUTORY", category: line.materialCategory, applicability: line.materialCategory === "EXEMPT" ? "NOT_APPLICABLE" : "REQUIRES_REVIEW", dueDate: null as string | null, monitoringState: line.materialCategory === "EXEMPT" ? "NOT_APPLICABLE" : "REQUIRES_REVIEW", policyVersion: "UNVERIFIED", basis: c.dispatchSource === "DIRECT_SUPPLIER" ? "WORKSHOP_RECEIPT_DATE" : "DISPATCH_DATE" },
    ...(c.expectedReturnDate ? [{ challanId: c._id, reference: c.reference, workshopId: c.workshopId, lineId: line._id, materialName: line.itemName, kind: "OPERATIONAL", category: line.materialCategory, applicability: "APPLICABLE", dueDate: c.expectedReturnDate, monitoringState: c.expectedReturnDate < today ? "OVERDUE" : c.expectedReturnDate === today ? "DUE_TODAY" : "ON_TRACK", policyVersion: "OPERATIONAL_V1", basis: "EXPECTED_RETURN_DATE" }] : [])]);
}
