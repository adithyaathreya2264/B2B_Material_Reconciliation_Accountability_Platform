import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { Repository } from "@/infrastructure/db/repositories/platform";
import { Platform } from "./service";
import type { Actor, Challan, MaterialLine } from "./model";
import { requireState as guard } from "./errors";
import { bson, latest, loadEvidence } from "./evidence";
import { decimalString, quantity, unitValue } from "../materials/domain/decimal";
import * as v from "./validation";
import { normalizeReference } from "./policy";
import { deadlineRows } from "./queries";
import { DEADLINE_POLICY } from "./deadlines";
type Evidence = Awaited<ReturnType<typeof loadEvidence>>;
function duplicateReturnReferences(evidence: Evidence, reference: string | undefined, except?: string) {
  if (!reference?.trim()) return [];
  const normalized = normalizeReference(reference);
  const groups = evidence.reports.filter(r => r.returnReference && r.reportGroupId !== except).filter(r => { try { return normalizeReference(r.returnReference!) === normalized; } catch { return false; } }).map(r => r.reportGroupId);
  return [...new Set(groups)];
}
function duplicateWarnings(ids: string[]) {
  return ids.length ? [{ code: "POSSIBLE_DUPLICATE_RETURN_REFERENCE", message: "This return reference was already recorded on this challan. Review the earlier shipment; distinct genuine partial returns remain permitted.", reportLineIds: ids }] : [];
}

export class MaterialPlatform extends Platform {
  async mutate<T extends { expectedRevision: string }>(actor: Actor, operationId: string, command: string, challanId: string, fields: T,
    action: (repo: Repository, c: Challan, evidence: Evidence) => Promise<Record<string, unknown>>,
    allowed: Challan["lifecycle"][] = ["ACTIVE"]) {
    return this.execute(actor, `${command}:${challanId}`, operationId, fields, async repo => {
      const c = await this.lock(repo, actor, challanId, fields.expectedRevision, allowed);
      const evidence = await loadEvidence(repo, c);
      const result = await action(repo, c, evidence);
      let lifecycle = result.lifecycle ?? c.lifecycle;
      let submissionStatus: Record<string, unknown> = {};
      if (c.lifecycle === "ACTIVE" || c.lifecycle === "CLOSED") {
        const head = { ...c, lifecycle: lifecycle as Challan["lifecycle"] };
        if (command.startsWith("MATERIAL_METADATA_CORRECTED:")) {
          const metadata = fields as T & { dispatchDate?: string; expectedReturnDate?: string | null };
          if (metadata.dispatchDate !== undefined) head.dispatchDate = metadata.dispatchDate;
          if (metadata.expectedReturnDate !== undefined) head.expectedReturnDate = metadata.expectedReturnDate;
        }
        const effective = await this.synchronize(repo, actor, head);
        const beforeDeadlines = deadlineRows(c, evidence.lines, evidence.effective), afterDeadlines = deadlineRows(effective.challan, effective.lines, effective.effective);
        if (!command.startsWith("MATERIAL_METADATA_CORRECTED:") && JSON.stringify(beforeDeadlines) !== JSON.stringify(afterDeadlines)) {
          await repo.insert("deadline_snapshots", { _id: randomUUID(), challanId, policyVersion: DEADLINE_POLICY, applicability: afterDeadlines.every(d => d.applicability === "NOT_APPLICABLE") ? "NOT_APPLICABLE" : afterDeadlines.some(d => d.applicability === "REQUIRES_REVIEW") ? "REQUIRES_REVIEW" : "APPLICABLE", basis: c.dispatchSource === "DIRECT_SUPPLIER" ? "WORKSHOP_RECEIPT_DATE" : "DISPATCH_DATE", evaluatedAt: new Date(), before: beforeDeadlines, after: afterDeadlines, reason: "reason" in fields && typeof fields.reason === "string" ? fields.reason : "Recorded evidence changed the deadline assessment." });
        }
        if (typeof result.submissionId === "string") {
          const ids = new Set(Array.isArray(result.reportLineIds) ? result.reportLineIds : result.reportLineId ? [result.reportLineId] : []);
          submissionStatus = { reports: effective.effective.flatMap(e => e.position.returnStates.filter(r => ids.has(r.reportId)).map(r => ({ ...r, lineId: e.line._id, unit: e.line.unit }))),
            anomalies: effective.effective.flatMap(e => e.position.conflicts.filter(f => f.family !== "UNMATCHED_RECEIPT").map(f => ({ lineId: e.line._id, type: f.family, quantity: f.quantity, unit: e.line.unit }))) };
        }
        if (c.lifecycle === "CLOSED" && result.lifecycle === undefined && !effective.effective.every(e => e.position.canClose)) {
          await repo.set("challans", c._id, { lifecycle: "ACTIVE" });
          for (const e of effective.effective) await repo.set("challan_line_positions", e.line._id, { lifecycle: "ACTIVE" });
          lifecycle = "ACTIVE";
          await this.audit(repo, actor, "CHALLAN_REOPENED_BY_CORRECTION", c._id, c._id);
        }
      }
      await this.audit(repo, actor, command, c._id, c._id, { reason: "reason" in fields ? fields.reason : undefined });
      return { challanId, revision: String(c.revision), ...result, ...submissionStatus, lifecycle };
    });
  }
  checkDate(date: string, c: Challan) {
    guard(date >= c.dispatchDate! && date <= v.businessToday(), "VALIDATION_FAILED", "Event date must be between dispatch and today.", 422);
  }
  line(evidence: Evidence, lineId: string): MaterialLine {
    const line = evidence.lines.find(l => l._id === lineId);
    guard(line?.unit, "RECORD_UNAVAILABLE", "Material line unavailable.", 404);
    return line;
  }
  async receipt(actor: Actor, operation: string, challanId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.receiptInput.parse(input);
    return this.mutate(actor, operation, "PHYSICAL_RECEIPT_RECORDED", challanId, fields, async (repo, c, evidence) => {
      this.checkDate(fields.receiptDate, c);
      const ids: string[] = [];
      for (const item of fields.lines) {
        const line = this.line(evidence, item.lineId);
        const accepted = quantity(item.acceptedQuantity, line.unit!);
        const rejected = quantity(item.rejectedQuantity, line.unit!);
        quantity(decimalString(accepted + rejected, 3), line.unit!);
        guard(accepted + rejected > 0n, "INVALID_QUANTITY", "A physical receipt must be positive. Use an inspection to record a zero count.", 422);
        guard(rejected === 0n || item.rejectionReason?.trim(), "VALIDATION_FAILED", "Explain the rejected material physically received.", 422);
        const event = this.event(actor, c, line._id);
        await repo.insert("material_movement_events", { ...event, rootEventId: event._id, kind: "PHYSICAL_RECEIPT_CONFIRMED", qtyDelta: bson(decimalString(accepted + rejected, 3)), acceptedDelta: bson(item.acceptedQuantity), rejectedDelta: bson(item.rejectedQuantity), revision: 1, eventDate: fields.receiptDate, rejectionReason: item.rejectionReason, provenance: "MANUFACTURER_MANUAL" });
        if (item.reportLineId) {
          const report = evidence.effective.find(e => e.line._id === line._id)?.reports.find(r => r.id === item.reportLineId && !r.withdrawn);
          guard(report, "INVALID_ALLOCATION", "Choose an active return report on this material line.", 422);
          guard(fields.receiptDate >= report.returnDispatchDate, "VALIDATION_FAILED", "Receipt cannot precede the linked return dispatch.", 422);
          await repo.insert("receipt_allocations", { ...this.event(actor, c, line._id), rootEventId: event._id, reportGroupId: item.reportLineId, action: "LINK" });
        }
        ids.push(event._id);
      }
      return { receiptIds: ids };
    });
  }
  async acknowledge(actor: Actor, operation: string, input: unknown) {
    this.assertWorkshop(actor); const fields = v.acknowledgementInput.parse(input);
    return this.mutate(actor, operation, "WORKSHOP_ACKNOWLEDGED", actor.challanId, fields, async (repo, c, evidence) => {
      this.checkDate(fields.receiptDate, c);
      const ids: string[] = [];
      const seen = new Set<string>();
      for (const item of fields.lines) {
        guard(!seen.has(item.lineId), "VALIDATION_FAILED", "A material line appears twice.", 422); seen.add(item.lineId);
        const line = this.line(evidence, item.lineId);
        const effective = evidence.effective.find(e => e.line._id === line._id)!;
        guard(!effective.acknowledgement, "CORRECTION_CONFLICT", "An acknowledgement already exists. Use a reasoned correction.");
        const q = quantity(item.receivedQuantity, line.unit!);
        guard(q === quantity(effective.position.dispatched, line.unit!) || fields.notes?.trim(), "VALIDATION_FAILED", "Explain the acknowledgement difference in notes.", 422);
        const event = this.event(actor, c, line._id);
        await repo.insert("workshop_acknowledgements", { ...event, grantId: actor.grantId, revision: 1, revisionKind: "ORIGINAL", acknowledgedQty: bson(item.receivedQuantity), declaredRepName: fields.submittedByName, receiptDate: fields.receiptDate, notes: fields.notes });
        ids.push(event._id);
      }
      return { submissionId: ids[0], acknowledgementIds: ids, recordedQuantities: fields.lines, recordedAt: new Date().toISOString() };
    });
  }
  async acknowledgementCorrection(actor: Actor, operation: string, lineId: string, input: unknown) {
    this.assertWorkshop(actor); const fields = v.acknowledgementCorrectionInput.parse(input);
    return this.mutate(actor, operation, `WORKSHOP_ACK_CORRECTED:${lineId}`, actor.challanId, fields, async (repo, c, evidence) => {
      this.checkDate(fields.receiptDate, c);
      const line = this.line(evidence, lineId);
      const prior = latest(evidence.acknowledgements.filter(a => a.lineId === lineId));
      guard(prior?._id === fields.previousRevisionId, "REVISION_CONFLICT", "Acknowledgement changed. Refresh first.");
      quantity(fields.receivedQuantity, line.unit!);
      const event = this.event(actor, c, lineId, fields.reason);
      await repo.insert("workshop_acknowledgements", { ...event, grantId: actor.grantId, revision: prior.revision + 1, revisionKind: "CORRECTION", acknowledgedQty: bson(fields.receivedQuantity), declaredRepName: fields.submittedByName, receiptDate: fields.receiptDate, notes: fields.notes });
      return { submissionId: event._id, recordedQuantities: [{ lineId, receivedQuantity: fields.receivedQuantity, unit: line.unit }], recordedAt: event.recordedAt.toISOString() };
    });
  }
  async returnReport(actor: Actor, operation: string, input: unknown) {
    this.assertWorkshop(actor); const fields = v.returnInput.parse(input);
    if (fields.returnReference?.trim()) normalizeReference(fields.returnReference);
    return this.mutate(actor, operation, "WORKSHOP_RETURN_REPORTED", actor.challanId, fields, async (repo, c, evidence) => {
      this.checkDate(fields.returnDispatchDate, c);
      const warnings = duplicateWarnings(duplicateReturnReferences(evidence, fields.returnReference));
      const submissionId = randomUUID(), reportIds: string[] = [], seen = new Set<string>();
      for (const item of fields.lines) {
        guard(!seen.has(item.lineId), "VALIDATION_FAILED", "A material line appears twice.", 422); seen.add(item.lineId);
        const line = this.line(evidence, item.lineId);
        quantity(item.reportedQuantity, line.unit!, true);
        const ack = evidence.effective.find(e => e.line._id === line._id)?.acknowledgement;
        guard(!ack || fields.returnDispatchDate >= ack.receiptDate, "VALIDATION_FAILED", "Return dispatch cannot precede acknowledged receipt.", 422);
        const event = this.event(actor, c, line._id);
        const reportGroupId = randomUUID();
        await repo.insert("workshop_return_reports", { ...event, grantId: actor.grantId, reportGroupId, submissionId, revision: 1, revisionKind: "ORIGINAL", claimedQty: bson(item.reportedQuantity), declaredRepName: fields.submittedByName, returnDispatchDate: fields.returnDispatchDate, returnReference: fields.returnReference, notes: fields.notes });
        reportIds.push(reportGroupId);
      }
      return { submissionId, reportLineIds: reportIds, warnings, recordedQuantities: fields.lines, recordedAt: new Date().toISOString() };
    });
  }
  async returnRevision(actor: Actor, operation: string, reportLineId: string, input: unknown) {
    this.assertWorkshop(actor); const fields = v.returnRevisionInput.parse(input);
    if (fields.returnReference?.trim()) normalizeReference(fields.returnReference);
    return this.mutate(actor, operation, `WORKSHOP_REPORT_REVISED:${reportLineId}`, actor.challanId, fields, async (repo, c, evidence) => {
      this.checkDate(fields.returnDispatchDate, c);
      const prior = latest(evidence.reports.filter(r => r.reportGroupId === reportLineId));
      guard(prior, "RECORD_UNAVAILABLE", "Return report unavailable.", 404);
      guard(prior._id === fields.previousRevisionId, "REVISION_CONFLICT", "Return report changed. Refresh first.");
      guard(prior.revisionKind !== "WITHDRAWAL", "WITHDRAWAL_REQUIRES_REVIEW", "A withdrawn report cannot be reactivated.");
      const line = this.line(evidence, prior.lineId);
      const effective = evidence.effective.find(e => e.line._id === line._id)!;
      if (fields.action === "WITHDRAWAL") {
        guard(!effective.receipts.some(r => r.reportId === reportLineId && quantity(r.accepted, line.unit!) + quantity(r.rejected, line.unit!) > 0n), "WITHDRAWAL_REQUIRES_REVIEW", "Manufacturer must unlink allocated receipts before this report can be withdrawn.");
      } else {
        guard(fields.reportedQuantity !== undefined, "INVALID_QUANTITY", "Enter the corrected return quantity.", 422);
        quantity(fields.reportedQuantity, line.unit!, true);
        guard(effective.receipts.filter(r => r.reportId === reportLineId).every(r => r.receiptDate >= fields.returnDispatchDate), "VALIDATION_FAILED", "Return date cannot follow a linked physical receipt.", 422);
      }
      const event = this.event(actor, c, line._id, fields.reason);
      await repo.insert("workshop_return_reports", { ...event, grantId: actor.grantId, reportGroupId: reportLineId, submissionId: event._id, revision: prior.revision + 1, revisionKind: fields.action, claimedQty: bson(fields.action === "WITHDRAWAL" ? "0" : fields.reportedQuantity!), declaredRepName: fields.submittedByName, returnDispatchDate: fields.returnDispatchDate, returnReference: fields.returnReference, notes: fields.notes });
      return { submissionId: event._id, reportLineId, recordedQuantities: [{ lineId: line._id, reportedQuantity: fields.action === "WITHDRAWAL" ? "0" : fields.reportedQuantity!, unit: line.unit }], recordedAt: event.recordedAt.toISOString(), warnings: duplicateWarnings(duplicateReturnReferences(evidence, fields.returnReference, reportLineId)) };
    });
  }
  async inspect(actor: Actor, operation: string, challanId: string, reportLineId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.inspectionInput.parse(input);
    return this.mutate(actor, operation, `RETURN_INSPECTED:${reportLineId}`, challanId, fields, async (repo, c, evidence) => {
      this.checkDate(fields.inspectionDate, c);
      const prior = latest(evidence.reports.filter(r => r.reportGroupId === reportLineId));
      guard(prior && prior.revisionKind !== "WITHDRAWAL", "RECORD_UNAVAILABLE", "Active return report unavailable.", 404);
      guard(prior._id === fields.reportRevisionId, "REVISION_CONFLICT", "Return report changed. Refresh before inspecting.");
      guard(fields.inspectionDate >= prior.returnDispatchDate, "VALIDATION_FAILED", "Inspection cannot precede return dispatch.", 422);
      const effective = evidence.effective.find(e => e.line._id === prior.lineId)!;
      const report = effective.position.returnStates.find(r => r.reportId === reportLineId)!;
      const previous = evidence.inspections.filter(i => i.reportGroupId === reportLineId).at(-1);
      guard(!(fields.explicitlyDisputed || previous?.explicitlyDisputed && !fields.explicitlyDisputed || (fields.inspectionState === "COMPLETE" && report.allocated === "0") || (previous?.inspectionState === "COMPLETE" && fields.inspectionState === "INCOMPLETE")) || fields.reason?.trim(), "VALIDATION_FAILED", "A reason is required for zero-count completion, changing an explicit dispute or reopening the count.", 422);
      await repo.insert("receipt_inspections", { ...this.event(actor, c, prior.lineId, fields.reason), reportGroupId: reportLineId, reportRevisionId: prior._id, inspectionState: fields.inspectionState, explicitlyDisputed: fields.explicitlyDisputed, inspectionDate: fields.inspectionDate });
      return { reportLineId };
    });
  }
  async correctReceipt(actor: Actor, operation: string, challanId: string, receiptId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.receiptCorrectionInput.parse(input);
    return this.mutate(actor, operation, `PHYSICAL_RECEIPT_CORRECTED:${receiptId}`, challanId, fields, async (repo, c, evidence) => {
      this.checkDate(fields.receiptDate, c);
      const effective = evidence.effective.find(e => e.receipts.some(r => r.id === receiptId));
      guard(effective, "RECORD_UNAVAILABLE", "Receipt unavailable.", 404);
      const receipt = effective.receipts.find(r => r.id === receiptId)!;
      guard(receipt.tipId === fields.targetEventId, "REVISION_CONFLICT", "Receipt changed. Refresh before correcting.");
      const unit = effective.line.unit!;
      const accepted = quantity(fields.correctedAcceptedQuantity, unit), rejected = quantity(fields.correctedRejectedQuantity, unit);
      quantity(decimalString(accepted + rejected, 3), unit);
      guard(rejected === 0n || fields.rejectionReason?.trim(), "VALIDATION_FAILED", "A rejection reason is required.", 422);
      const aDelta = accepted - quantity(receipt.accepted, unit), rDelta = rejected - quantity(receipt.rejected, unit);
      guard(aDelta !== 0n || rDelta !== 0n || fields.receiptDate !== receipt.receiptDate || fields.rejectionReason !== receipt.rejectionReason, "CORRECTION_CONFLICT", "This correction does not change the receipt.");
      const report = effective.reports.find(r => r.id === receipt.reportId);
      guard(!report || fields.receiptDate >= report.returnDispatchDate, "VALIDATION_FAILED", "Receipt cannot precede linked return dispatch.", 422);
      await repo.insert("material_movement_events", { ...this.event(actor, c, effective.line._id, fields.reason), rootEventId: receiptId, kind: "PHYSICAL_RECEIPT_ADJUSTED", qtyDelta: bson(decimalString(aDelta + rDelta, 3)), acceptedDelta: bson(decimalString(aDelta, 3)), rejectedDelta: bson(decimalString(rDelta, 3)), revision: receipt.revision + 1, eventDate: fields.receiptDate, rejectionReason: fields.rejectionReason, provenance: "MANUFACTURER_MANUAL" });
      if (accepted + rejected === 0n && receipt.reportId) await repo.insert("receipt_allocations", { ...this.event(actor, c, effective.line._id, fields.reason), rootEventId: receiptId, reportGroupId: receipt.reportId, action: "UNLINK" });
      return { receiptId };
    }, ["ACTIVE", "CLOSED"]);
  }
  async correctDispatch(actor: Actor, operation: string, challanId: string, lineId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.dispatchCorrectionInput.parse(input);
    return this.mutate(actor, operation, `DISPATCH_CORRECTED:${lineId}`, challanId, fields, async (repo, c, evidence) => {
      const line = this.line(evidence, lineId), effective = evidence.effective.find(e => e.line._id === lineId)!;
      guard(effective.dispatchTipId === fields.targetEventId, "REVISION_CONFLICT", "Dispatch changed. Refresh before correcting.");
      const desired = quantity(fields.correctedQuantity, line.unit!, true);
      const delta = desired - quantity(effective.position.dispatched, line.unit!);
      guard(delta !== 0n, "CORRECTION_CONFLICT", "The corrected dispatch quantity is unchanged.");
      const root = evidence.movements.find(e => e.lineId === lineId && e.kind === "DISPATCH_CONFIRMED")!;
      const tip = latest(evidence.movements.filter(e => e.lineId === lineId && e.kind.startsWith("DISPATCH")))!;
      await repo.insert("material_movement_events", { ...this.event(actor, c, lineId, fields.reason), rootEventId: root.rootEventId, kind: "DISPATCH_ADJUSTED", qtyDelta: bson(decimalString(delta, 3)), acceptedDelta: bson("0"), rejectedDelta: bson("0"), revision: tip.revision + 1, eventDate: c.dispatchDate!, provenance: "MANUFACTURER_MANUAL" });
      return { lineId };
    }, ["ACTIVE", "CLOSED"]);
  }
  async allocate(actor: Actor, operation: string, challanId: string, receiptId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.allocationInput.parse(input);
    return this.mutate(actor, operation, `RECEIPT_ALLOCATION_CHANGED:${receiptId}`, challanId, fields, async (repo, c, evidence) => {
      const e = evidence.effective.find(e => e.receipts.some(r => r.id === receiptId));
      guard(e, "RECORD_UNAVAILABLE", "Receipt unavailable.", 404);
      const receipt = e.receipts.find(r => r.id === receiptId)!;
      if (fields.action === "LINK") {
        const report = e.reports.find(r => r.id === fields.reportLineId && !r.withdrawn);
        guard(report && receipt.accepted !== "0" || report && receipt.rejected !== "0", "INVALID_ALLOCATION", "Select an active report and positive physical receipt on this line.", 422);
        guard(receipt.receiptDate >= report.returnDispatchDate, "VALIDATION_FAILED", "Receipt cannot precede return dispatch.", 422);
        guard(receipt.reportId !== report.id, "CORRECTION_CONFLICT", "This receipt is already linked to that report.");
      } else guard(receipt.reportId, "INVALID_ALLOCATION", "Receipt has no active allocation.", 422);
      await repo.insert("receipt_allocations", { ...this.event(actor, c, e.line._id, fields.reason), rootEventId: receiptId, reportGroupId: fields.action === "LINK" ? fields.reportLineId! : receipt.reportId!, action: fields.action });
      return { receiptId };
    });
  }
  async lifecycle(actor: Actor, operation: string, challanId: string, action: "cancel" | "close" | "reopen", input: unknown) {
    this.assertManufacturer(actor);
    const fields = action === "reopen" ? v.reasonedRevision.parse(input) : v.commandRevision.parse(input);
    return this.mutate(actor, operation, `CHALLAN_${action.toUpperCase()}`, challanId, fields, async (repo, c, evidence) => {
      if (action === "close") {
        const conflicts = await repo.find("discrepancies", { challanId });
        guard(evidence.effective.length && evidence.effective.every(e => e.position.canClose) && conflicts.every(d => d.condition === "CLEARED"), "CLOSURE_BLOCKED", "Closure requires zero outstanding, matched independent reports, no unmatched receipts and no remaining conflicts.");
      }
      const lifecycle = action === "cancel" ? "CANCELLED" : action === "close" ? "CLOSED" : "ACTIVE";
      await repo.set("challans", challanId, { lifecycle, ...(action === "close" ? { closedAt: new Date() } : {}) });
      return { lifecycle };
    }, action === "cancel" ? ["DRAFT"] : action === "close" ? ["ACTIVE"] : ["CLOSED"]);
  }
  async investigate(actor: Actor, operation: string, discrepancyId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.investigationInput.parse(input);
    const existing = await this.read(actor, repo => repo.one("discrepancies", { _id: discrepancyId }));
    guard(existing, "RECORD_UNAVAILABLE", "Discrepancy unavailable.", 404);
    return this.mutate(actor, operation, `DISCREPANCY_ACTION:${discrepancyId}`, existing.challanId, fields, async repo => {
      const d = await repo.one("discrepancies", { _id: discrepancyId });
      guard(d, "RECORD_UNAVAILABLE", "Discrepancy unavailable.", 404);
      guard(d.condition !== "CLEARED" || fields.action === "ADD_NOTE", "CORRECTION_CONFLICT", "This discrepancy has already reconciled.");
      const status = fields.action === "START_REVIEW" ? "UNDER_REVIEW" : fields.action === "EXPLAIN" ? "EXPLAINED" : d.status;
      await repo.set("discrepancies", d._id, { status, updatedAt: new Date() });
      await repo.insert("discrepancy_events", { _id: randomUUID(), challanId: d.challanId, discrepancyId, status, note: fields.note, actorKind: actor.kind, actorId: actor.userId, recordedAt: new Date() });
      return { discrepancyId, status };
    }, ["ACTIVE", "CLOSED"]);
  }
  async metadata(actor: Actor, operation: string, challanId: string, lineId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.metadataCorrectionInput.parse(input);
    return this.mutate(actor, operation, `MATERIAL_METADATA_CORRECTED:${lineId}`, challanId, fields, async (repo, c, evidence) => {
      const line = this.line(evidence, lineId);
      guard(fields.unitMaterialValue !== undefined || fields.category !== undefined || fields.dispatchDate !== undefined || fields.expectedReturnDate !== undefined, "VALIDATION_FAILED", "Choose a value, classification or deadline basis to correct.", 422);
      if (fields.unitMaterialValue != null) unitValue(fields.unitMaterialValue);
      const beforeDeadlines = deadlineRows(c, evidence.lines, evidence.effective);
      const dispatchDate = fields.dispatchDate ?? c.dispatchDate!;
      const expectedReturnDate = fields.expectedReturnDate === undefined ? c.expectedReturnDate : fields.expectedReturnDate;
      guard(dispatchDate <= v.businessToday() && (!expectedReturnDate || expectedReturnDate >= dispatchDate), "VALIDATION_FAILED", "Check the corrected dispatch and expected-return dates.", 422);
      if (fields.dispatchDate !== undefined && fields.dispatchDate !== c.dispatchDate) {
        const dates = [...evidence.acknowledgements.map(a => a.receiptDate), ...evidence.reports.map(r => r.returnDispatchDate), ...evidence.movements.filter(m => m.kind.startsWith("PHYSICAL_RECEIPT")).map(m => m.eventDate)];
        guard(dates.every(date => date >= dispatchDate), "CORRECTION_CONFLICT", "Corrected dispatch cannot follow existing receipt or workshop evidence.");
        for (const e of evidence.effective) {
          const prior = evidence.movements.filter(m => m.lineId === e.line._id && m.kind.startsWith("DISPATCH")).sort((a, b) => a.aggregateRevision - b.aggregateRevision).at(-1)!;
          await repo.insert("material_movement_events", { ...this.event(actor, c, e.line._id, fields.reason), rootEventId: prior.rootEventId, kind: "DISPATCH_ADJUSTED", revision: prior.revision + 1, qtyDelta: bson("0"), acceptedDelta: bson("0"), rejectedDelta: bson("0"), eventDate: dispatchDate, provenance: "MANUFACTURER_MANUAL" });
        }
      }
      await this.audit(repo, actor, "MATERIAL_METADATA_PREVIOUS_VALUE", lineId, challanId, { unitMaterialValue: line.unitValue?.toString() ?? null, category: line.materialCategory, dispatchDate: c.dispatchDate, expectedReturnDate: c.expectedReturnDate, reason: fields.reason });
      if (fields.dispatchDate !== undefined || fields.expectedReturnDate !== undefined) await repo.set("challans", c._id, { dispatchDate, expectedReturnDate });
      await repo.set("challan_lines", lineId, { ...(fields.unitMaterialValue !== undefined ? { unitValue: fields.unitMaterialValue === null ? null : bson(fields.unitMaterialValue) } : {}), ...(fields.category ? { materialCategory: fields.category } : {}), updatedAt: new Date() });
      if (fields.category || fields.dispatchDate !== undefined || fields.expectedReturnDate !== undefined) {
        const after = await loadEvidence(repo, { ...c, dispatchDate, expectedReturnDate });
        const afterDeadlines = deadlineRows({ ...c, dispatchDate, expectedReturnDate }, after.lines, after.effective);
        const applicability = afterDeadlines.every(d => d.applicability === "NOT_APPLICABLE") ? "NOT_APPLICABLE" : afterDeadlines.some(d => d.applicability === "REQUIRES_REVIEW") ? "REQUIRES_REVIEW" : "APPLICABLE";
        await repo.insert("deadline_snapshots", { _id: randomUUID(), challanId: c._id, policyVersion: DEADLINE_POLICY, applicability, basis: c.dispatchSource === "DIRECT_SUPPLIER" ? "WORKSHOP_RECEIPT_DATE" : "DISPATCH_DATE", evaluatedAt: new Date(), before: beforeDeadlines, after: afterDeadlines, reason: fields.reason });
      }
      return { lineId };
    }, ["ACTIVE", "CLOSED"]);
  }
}
export type DraftFields = z.infer<typeof v.draftInput>;
