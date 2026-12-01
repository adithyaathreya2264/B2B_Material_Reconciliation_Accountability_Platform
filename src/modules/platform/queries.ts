import type { Repository } from "@/infrastructure/db/repositories/platform";
import type { Challan, Discrepancy } from "./model";
import { loadEvidence } from "./evidence";
import { requireState as guard } from "./errors";
import { businessToday } from "./validation";
import { draftIssues } from "./draft-review";
import { getApplicationOrigin } from "@/infrastructure/config";
import { moneyFromProduct, quantity } from "../materials/domain/decimal";
import { numbering } from "./policy";
import { deadlineAssessment, reassessDeadline } from "./deadlines";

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
  const deadlineHistory = await repo.find("deadline_snapshots", { challanId: id });
  const validationIssues = c.lifecycle === "DRAFT" ? draftIssues(c, evidence.lines, workshop?.status === "ACTIVE") : [];
  const warnings: { message: string; challanId: string }[] = [];
  if (c.lifecycle === "DRAFT" && c.reference && c.challanDate) {
    const current = numbering(c.reference, c.challanDate);
    for (const other of await repo.find("challans", current)) {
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
    deadlines: deadlineRows(c, evidence.lines, evidence.effective), deadlineHistory, discrepancies, discrepancyEvents,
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
export async function discrepancyRows(repo: Repository, rows: Discrepancy[]) {
  const unique = (ids: string[]) => [...new Set(ids)];
  const challans = await repo.byIds("challans", unique(rows.map(d => d.challanId)));
  const workshops = await repo.byIds("workshops", unique(rows.map(d => d.workshopId)));
  const lines = await repo.byIds("challan_lines", unique(rows.map(d => d.lineId)));
  return rows.map(d => ({ ...d, reference: challans.find(c => c._id === d.challanId)?.reference ?? null, workshopName: workshops.find(w => w._id === d.workshopId)?.name ?? "Workshop", materialName: lines.find(l => l._id === d.lineId)?.itemName ?? null, unit: lines.find(l => l._id === d.lineId)?.unit ?? null, dispatchDate: challans.find(c => c._id === d.challanId)?.dispatchDate ?? null, appUrl: `${getApplicationOrigin()}/challans/${d.challanId}#discrepancy-${d._id}`, related: { challanUrl: `/challans/${d.challanId}`, materialUrl: `/challans/${d.challanId}#positions`, workshopUrl: `/workshops/${d.workshopId}` } }));
}
export async function discrepancyDetail(repo: Repository, d: Discrepancy) {
  const events = await repo.find("discrepancy_events", { discrepancyId: d._id });
  const evidence = events.filter(e => e.evidence?.basis).at(-1)?.evidence?.basis;
  const basis = evidence && typeof evidence === "object" ? evidence as Record<string, unknown> : {};
  const record = (v: unknown) => v && typeof v === "object" ? v as Record<string, unknown> : {};
  const references = [
    ...typeof record(basis.acknowledgement).revisionId === "string" ? [{ kind: "ACKNOWLEDGEMENT", revisionId: record(basis.acknowledgement).revisionId }] : [],
    ...typeof record(basis.report).id === "string" ? [{ kind: "RETURN_REPORT", reportLineId: record(basis.report).id, revisionId: record(basis.report).revisionId }] : [],
    ...Array.isArray(basis.receipts) ? basis.receipts.map(record).map(r => ({ kind: "PHYSICAL_RECEIPT", receiptId: r.id, revisionId: r.tipId })) : [],
  ];
  return { ...(await discrepancyRows(repo, [d]))[0], events, relatedTransactions: references };
}
export async function challanRegister(repo: Repository, options: { filter?: Partial<Pick<Challan, "lifecycle" | "workshopId">>; after?: string; limit?: number } = {}) {
  const rows = await repo.reporting.register(options.filter, options.after, options.limit ?? 100);
  return rows.map(({ lines, positions, workshops, conflictCounts, ...c }) => ({ ...c, revision: String(c.revision), workshopName: workshops[0]?.name ?? "Not selected",
    materials: lines.map(l => {
      const p = positions.find(p => p._id === l._id);
      return { lineId: l._id, name: l.itemName, unit: l.unit, dispatched: p?.dispatchedTotal.toString() ?? l.dispatchedQty?.toString() ?? null,
        accepted: p?.acceptedTotal.toString() ?? null, rejected: p?.rejectedTotal.toString() ?? null, outstanding: p?.outstandingTotal.toString() ?? null, acknowledged: p?.workshopAckQty?.toString() ?? null, category: l.materialCategory, deadlines: p?.deadlines?.map(d => reassessDeadline(d, businessToday())) ?? [] };
    }), openDiscrepancyCount: conflictCounts[0]?.count ?? 0,
  }));
}
export type RegisterRow = Awaited<ReturnType<typeof challanRegister>>[number];
export async function outstanding(repo: Repository, options: { workshopId?: string; after?: string; limit?: number; queueOnly?: boolean; queueType?: string; outstandingOnly?: boolean } = {}) {
  const rows = await repo.reporting.positions({ ...options, outstandingOnly: options.outstandingOnly ?? !options.queueOnly });
  return rows.map(p => ({ ...p.current!, challanId: p.challanId, reference: p.reference ?? null, workshopId: p.workshopId!, workshopName: p.workshopName, materialName: p.materialName ?? null, unitMaterialValue: p.unitMaterialValue ?? null, currency: "INR", appUrl: `${getApplicationOrigin()}/challans/${p.challanId}`, dispatchDate: p.dispatchDate ?? null, expectedReturnDate: p.expectedReturnDate ?? null }));
}
export function aggregateValuation(rows: { knownValue: { toString(): string }; unvaluedLines: number }[]) {
  let exact = 0n;
  for (const row of rows) {
    const raw = row.knownValue.toString();
    if (!/^\d+(?:\.\d{1,7})?$/.test(raw)) throw new Error("Unexpected aggregate decimal precision.");
    const [integer, fraction = ""] = raw.split("."); exact += BigInt(integer) * 10000000n + BigInt(fraction.padEnd(7, "0"));
  }
  return { knownOutstandingValue: moneyFromProduct(exact), unvaluedLineCount: rows.reduce((sum, r) => sum + r.unvaluedLines, 0), currency: "INR" as const };
}
export async function workshopSummaries(repo: Repository, options: { status?: "ACTIVE" | "INACTIVE"; after?: string; limit?: number } = {}) {
  const workshops = await repo.page("workshops", options.status ? { status: options.status } : {}, options.after, options.limit);
  const ids = workshops.map(w => w._id), totals = await repo.reporting.totals(ids), counts = await repo.reporting.workshopCounts(ids);
  return workshops.map(w => ({ ...w, revision: String(w.revision), ...aggregateValuation(totals.filter(p => p._id.workshopId === w._id)),
    activeChallanCount: counts.active.find(c => c._id === w._id)?.count ?? 0,
    openDiscrepancyCount: counts.conflicts.find(c => c._id === w._id)?.count ?? 0,
  }));
}
export async function dashboardSummary(repo: Repository) {
  const today = businessToday();
  const facts = await repo.reporting.overview(today, new Date(`${today.slice(0, 7)}-01T00:00:00+05:30`), new Date());
  const positions = facts.positionFacts[0];
  const totals = positions?.totals ?? [], counts = { challans: facts.challans, discrepancies: facts.discrepancies }, deadlines = positions?.deadlines ?? [], current = positions?.current[0], monthly = facts.monthly, recentActivity = facts.recentActivity;
  return { ...aggregateValuation(totals), counts, deadlineCounts: deadlines, currentReconciliation: current ?? { acknowledgementSubjects: 0, matchedAcknowledgements: 0, returnSubjects: 0, matchedReturns: 0 }, monthly: { month: today.slice(0, 7), milestones: monthly, interpretation: "Historical first matches count once; reopened/corrected subjects remain in history. Current ratios use present acknowledgement subjects and nonwithdrawn return subjects, including closed challans." }, missingAcknowledgementCount: totals.reduce((sum, r) => sum + r.missingAcknowledgements, 0), pendingReceiptLineCount: totals.reduce((sum, r) => sum + r.pendingLines, 0), unmatchedReceiptLineCount: totals.reduce((sum, r) => sum + r.unmatchedLines, 0), outstandingLineCount: totals.reduce((sum, r) => sum + r.outstandingLines, 0), recentActivity: recentActivity.map(e => ({ action: e.action, recordedAt: e.recordedAt, appUrl: e.challanId ? `/challans/${e.challanId}#timeline` : "/settings" })), valuationAggregation: "Exact known outstanding values are rounded once. Discrepancy exposures can overlap and are not summed." };
}
export function deadlineRows(c: Pick<Challan, "_id" | "reference" | "workshopId" | "dispatchSource" | "dispatchDate" | "expectedReturnDate" | "lifecycle">, lines: { _id: string; itemName: string | null; materialCategory: string }[], effective: Awaited<ReturnType<typeof loadEvidence>>["effective"] = [], evaluationDate = businessToday()) {
  if (c.lifecycle === "DRAFT" || c.lifecycle === "CANCELLED") return [];
  return lines.flatMap(line => {
    const e = effective.find(e => e.line._id === line._id);
    const direct = c.dispatchSource === "DIRECT_SUPPLIER";
    const receiptEstablished = e?.acknowledgement && quantity(e.acknowledgement.quantity, e.line.unit!) === quantity(e.position.dispatched, e.line.unit!) && !e.position.conflicts.some(f => f.family === "ACK_MISMATCH");
    const basisDate = direct ? receiptEstablished ? e!.acknowledgement!.receiptDate : null : c.dispatchDate;
    const common = { category: line.materialCategory, dispatched: e?.position.dispatched ?? "0", receipts: e?.receipts ?? [], evaluationDate };
    const assessments = [deadlineAssessment({ ...common, kind: "STATUTORY", basis: direct ? "WORKSHOP_RECEIPT_DATE" : "DISPATCH_DATE", basisDate, basisEventId: direct ? e?.acknowledgement?.revisionId : e?.dispatchTipId, reviewReason: !e ? "Current material evidence is required." : direct && !receiptEstablished ? "Direct delivery requires an independently established workshop receipt date and quantity." : undefined }),
      ...c.expectedReturnDate ? [deadlineAssessment({ ...common, kind: "OPERATIONAL", basis: "EXPECTED_RETURN_DATE", basisDate: c.expectedReturnDate, dueDate: c.expectedReturnDate, reviewReason: e ? undefined : "Current material evidence is required." })] : []];
    return assessments.map(assessment => ({ challanId: c._id, reference: c.reference, workshopId: c.workshopId, lineId: line._id, materialName: line.itemName, lifecycle: c.lifecycle, appUrl: `${getApplicationOrigin()}/challans/${c._id}`, ...assessment }));
  });
}
