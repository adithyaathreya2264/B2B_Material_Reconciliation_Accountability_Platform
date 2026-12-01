import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { WorkflowFixture } from "./helpers/workflow-fixture";
import { foldEvidence, loadEvidence } from "../src/modules/platform/evidence";
import type { Actor } from "../src/modules/platform/model";

describe.skipIf(!process.env.TEST_RUNTIME_MONGODB_URI)("IMP-09–13 extended material commands on Atlas", () => {
  const f = new WorkflowFixture();
  beforeAll(async () => { await f.open(); });
  afterAll(async () => { await f.close(); });
  async function fixture(multi = false, qty = "500", unit: "PCS" | "KG" = "PCS") { const owner = await f.owner(); return { owner, ...await f.active(owner, qty, unit, multi) }; }
  const detail = (a: Awaited<ReturnType<typeof fixture>>) => f.detail(a.owner, a.id);
  async function report(a: Awaited<ReturnType<typeof fixture>>, quantity: string, lineId = a.lineId, date = "2026-11-02") {
    const result = await f.service.returnReport(a.actor, randomUUID(), { expectedRevision: (await detail(a)).revision, submittedByName: "Synthetic operator", returnDispatchDate: date, lines: [{ lineId, reportedQuantity: quantity }] });
    return (result.reportLineIds as string[])[0];
  }
  async function receipt(a: Awaited<ReturnType<typeof fixture>>, accepted: string, rejected = "0", reportLineId?: string, lineId = a.lineId) {
    const result = await f.service.receipt(a.owner, randomUUID(), a.id, { expectedRevision: (await detail(a)).revision, receiptDate: "2026-11-03", lines: [{ lineId, acceptedQuantity: accepted, rejectedQuantity: rejected, rejectionReason: rejected === "0" ? undefined : "Fixture quality defect", reportLineId }] });
    return (result.receiptIds as string[])[0];
  }
  async function ack(a: Awaited<ReturnType<typeof fixture>>, value = "500", date = "2026-11-01") {
    return f.service.acknowledge(a.actor, randomUUID(), { expectedRevision: (await detail(a)).revision, submittedByName: "Synthetic operator", receiptDate: date, notes: "Independent fixture count", lines: [{ lineId: a.lineId, receivedQuantity: value }] });
  }
  async function complete(a: Awaited<ReturnType<typeof fixture>>, rid: string) {
    const c = await detail(a), r = c.lines.flatMap(l => l.reports ?? []).find(r => r.id === rid)!;
    await f.service.inspect(a.owner, randomUUID(), a.id, rid, { expectedRevision: c.revision, reportRevisionId: r.revisionId, inspectionState: "COMPLETE", explicitlyDisputed: false, inspectionDate: "2026-11-04", reason: "Count complete" });
  }
  it("A-04 retains inspection and explanation after a note/reference-only revision", async () => {
    const a = await fixture(); await ack(a); const rid = await report(a, "20"); await receipt(a, "10", "0", rid); await complete(a, rid);
    let c = await detail(a); const d = c.discrepancies.find(d => d.family === "RETURN_MISMATCH")!;
    await f.service.investigate(a.owner, randomUUID(), d._id, { expectedRevision: c.revision, action: "EXPLAIN", note: "The physical count is being reviewed" });
    c = await detail(a);
    await f.service.returnRevision(a.actor, randomUUID(), rid, { expectedRevision: c.revision, previousRevisionId: c.lines[0].reports![0].revisionId, action: "CORRECTION", reportedQuantity: "20", returnDispatchDate: "2026-11-02", returnReference: "REF-CORRECTED", submittedByName: "Corrected representative spelling", notes: "Only narrative/reference changed", reason: "Correct narrative, retain actual shipment facts" });
    c = await detail(a); expect(c.lines[0].reports![0]).toMatchObject({ inspectionComplete: true, inspectionStale: false });
    expect(c.discrepancies.find(row => row._id === d._id)).toMatchObject({ _id: d._id, status: "EXPLAINED", condition: "ACTIONABLE", quantity: "10" });
    expect(c.lines[0].position!.returnStates[0].status).toBe("DISPUTED");
  });
  it("A-05 counts a matched subject once while an unrelated report remains disputed", async () => {
    const a = await fixture(); await ack(a); const first = await report(a, "20"), second = await report(a, "30");
    await receipt(a, "10", "0", second); await complete(a, second); await receipt(a, "20", "0", first);
    let c = await detail(a); expect(c.timeline.filter(e => e.action === "RETURN_FIRST_MUTUAL_MATCH").map(e => e.targetId)).toEqual([first]);
    await complete(a, second); c = await detail(a); expect(c.timeline.filter(e => e.action === "RETURN_FIRST_MUTUAL_MATCH").length).toBe(1);
  });
  it("A-06 warns about duplicate document references without blocking valid partial shipments", async () => {
    const a = await fixture();
    const submit = async (ref: string, amount: string) => f.service.returnReport(a.actor, randomUUID(), { expectedRevision: (await detail(a)).revision, submittedByName: "Operator", returnReference: ref, returnDispatchDate: "2026-11-02", lines: [{ lineId: a.lineId, reportedQuantity: amount }] });
    const first = await submit("RETURN-01", "20");
    expect(first).toMatchObject({ warnings: [], recordedQuantities: [{ lineId: a.lineId, reportedQuantity: "20" }], reports: [{ status: "AWAITING_RECEIPT", reported: "20", allocated: "0" }] });
    const second = await submit(" return-01 ", "10");
    expect(second).toMatchObject({ warnings: [{ code: "POSSIBLE_DUPLICATE_RETURN_REFERENCE", reportLineIds: first.reportLineIds }], reports: [{ reported: "10" }] });
    expect((await detail(a)).lines[0].position).toMatchObject({ claimed: "30", outstanding: "500" });
    expect(JSON.stringify(second)).not.toMatch(/unitMaterialValue|estimatedValue|outstandingValue/);
  });
  it("A-02 retains prior date bases, independent receipt chronology and physical quantities", async () => {
    const a = await fixture(); await ack(a); const before = await detail(a);
    expect(before.deadlines[0]).toMatchObject({ dueDate: "2027-11-01", basisDate: "2026-11-01", basis: "DISPATCH_DATE" });
    await f.service.metadata(a.owner, randomUUID(), a.id, a.lineId, { expectedRevision: before.revision, dispatchDate: "2026-10-31", expectedReturnDate: "2026-11-15", reason: "Correct the original shipment date from the source document" });
    const after = await detail(a);
    expect(after.deadlines[0]).toMatchObject({ dueDate: "2027-10-31", basisDate: "2026-10-31" });
    expect(after.lines[0].position).toMatchObject({ dispatched: "500", outstanding: "500" });
    expect(after.deadlineHistory).toHaveLength(before.deadlineHistory.length + 1);
    expect(after.deadlineHistory.find(d => d.reason)).toMatchObject({ before: [{ basisDate: "2026-11-01" }], after: [{ basisDate: "2026-10-31" }, { kind: "OPERATIONAL", dueDate: "2026-11-15" }] });
    expect(after.movementHistory.filter(m => m.kind === "DISPATCH_ADJUSTED")).toMatchObject([{ qtyDelta: "0", eventDate: "2026-10-31", reason: "Correct the original shipment date from the source document" }]);
    await expect(f.service.metadata(a.owner, randomUUID(), a.id, a.lineId, { expectedRevision: after.revision, dispatchDate: "2026-11-02", reason: "Invalid date after workshop receipt" })).rejects.toThrow("cannot follow");
    expect((await detail(a)).revision).toBe(after.revision);
  });
  it("DM-T01/INV-03 preserves incomplete drafts and cancellation without creating ledger entries", async () => {
    const o = await f.owner("draft");
    const created = await f.service.saveDraft(o, randomUUID(), {});
    expect((created.validationIssues as unknown[]).length).toBeGreaterThan(0);
    const id = created.challanId as string;
    await expect(f.service.confirm(o, randomUUID(), id, { expectedRevision: "1" })).rejects.toThrow("Complete the challan");
    await f.service.lifecycle(o, randomUUID(), id, "cancel", { expectedRevision: "1" });
    const c = await f.detail(o, id); expect(c.lifecycle).toBe("CANCELLED"); expect(c.movementHistory).toEqual([]);
    await expect(f.service.saveDraft(o, randomUUID(), { expectedRevision: c.revision, reference: "CANCELLED-EDIT" }, id)).rejects.toThrow("current challan state");
  });
  it("DM-T11/44 keeps rejected-outside and scrap notes outside the physical ledger and rejects privileged fields", async () => {
    const a = await fixture(); await receipt(a, "300");
    await f.service.returnReport(a.actor, randomUUID(), { expectedRevision: (await detail(a)).revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", notes: "20 pieces rejected and still outside; 20 scrap claimed", lines: [{ lineId: a.lineId, reportedQuantity: "300" }] });
    expect((await detail(a)).lines[0].position!.outstanding).toBe("200");
    await expect(f.service.receipt(a.owner, randomUUID(), a.id, { expectedRevision: (await detail(a)).revision, receiptDate: "2026-11-03", scrapQuantity: "20", lines: [{ lineId: a.lineId, acceptedQuantity: "0", rejectedQuantity: "0" }] })).rejects.toThrow();
  });
  it("DM-T17/18/19 explicitly reallocates whole roots without double allocation or a second physical receipt", async () => {
    const a = await fixture(true), root = await receipt(a, "100"), r1 = await report(a, "100"), r2 = await report(a, "100");
    let c = await detail(a); expect(c.lines[0].position!.unmatched).toBe("100");
    await f.service.allocate(a.owner, randomUUID(), a.id, root, { expectedRevision: c.revision, action: "LINK", reportLineId: r1, reason: "Match the independent return" });
    c = await detail(a); expect(c.lines[0].position!.unmatched).toBe("0");
    const revision = c.revision;
    const result = await Promise.allSettled([
      f.service.allocate(a.owner, randomUUID(), a.id, root, { expectedRevision: revision, action: "LINK", reportLineId: r2, reason: "Correct allocation" }),
      f.service.allocate(a.owner, randomUUID(), a.id, root, { expectedRevision: revision, action: "UNLINK", reason: "Competing allocation change" }),
    ]);
    expect(result.filter(r => r.status === "fulfilled").length).toBe(1);
    c = await detail(a);
    expect(c.lines[0].receipts!.length).toBe(1); expect(c.lines[0].position!.outstanding).toBe("400");
    const allocated = c.lines[0].position!.returnStates.reduce((sum, r) => sum + BigInt(r.allocated), 0n); expect(allocated === 0n || allocated === 100n).toBe(true);
    const foreignLineReport = await report(a, "10", c.lines[1].lineId);
    const before = await detail(a);
    await expect(f.service.allocate(a.owner, randomUUID(), a.id, root, { expectedRevision: before.revision, action: "LINK", reportLineId: foreignLineReport, reason: "Wrong material" })).rejects.toThrow("active report");
    expect((await detail(a)).revision).toBe(before.revision);
    const other = await fixture(), otherReport = await report(other, "10");
    await expect(f.service.allocate(a.owner, randomUUID(), a.id, root, { expectedRevision: before.revision, action: "LINK", reportLineId: otherReport, reason: "Wrong tenant" })).rejects.toThrow("active report");
  });
  it("DM-T25 preserves withdrawal history, blocks allocated withdrawal and prohibits reactivation", async () => {
    const a = await fixture(), rid = await report(a, "100"), root = await receipt(a, "100", "0", rid); let c = await detail(a);
    const input = { expectedRevision: c.revision, previousRevisionId: c.lines[0].reports![0].revisionId, action: "WITHDRAWAL", returnDispatchDate: "2026-11-02", submittedByName: "Operator", reason: "Wrong report" };
    await expect(f.service.returnRevision(a.actor, randomUUID(), rid, input)).rejects.toThrow("unlink allocated receipts");
    expect((await detail(a)).revision).toBe(c.revision);
    await f.service.allocate(a.owner, randomUUID(), a.id, root, { expectedRevision: c.revision, action: "UNLINK", reason: "Prepare report withdrawal" });
    c = await detail(a);
    await f.service.returnRevision(a.actor, randomUUID(), rid, { ...input, expectedRevision: c.revision });
    c = await detail(a); expect(c.lines[0].reports![0]).toMatchObject({ quantity: "0", withdrawn: true }); expect(c.lines[0].position!.outstanding).toBe("400"); expect(c.reportHistory.map(r => r.claimedQty)).toEqual(["100", "0"]);
    await expect(f.service.returnRevision(a.actor, randomUUID(), rid, { ...input, expectedRevision: c.revision, previousRevisionId: c.lines[0].reports![0].revisionId, action: "CORRECTION", reportedQuantity: "100" })).rejects.toThrow("cannot be reactivated");
  });
  it("correction chronology prevents acknowledgements after returns and returns before acknowledged receipt", async () => {
    const a = await fixture(); await report(a, "50");
    let c = await detail(a);
    await expect(ack(a, "500", "2026-11-03")).rejects.toThrow("after an active return"); expect((await detail(a)).revision).toBe(c.revision);
    await ack(a); c = await detail(a);
    await expect(f.service.acknowledgementCorrection(a.actor, randomUUID(), a.lineId, { expectedRevision: c.revision, previousRevisionId: c.lines[0].acknowledgement!.revisionId, receivedQuantity: "500", receiptDate: "2026-11-03", submittedByName: "Operator", reason: "Invalid corrected date" })).rejects.toThrow("after an active return");
    const b = await fixture(); await ack(b, "500", "2026-11-05"); const rid = await report(b, "50", b.lineId, "2026-11-06"), current = await detail(b);
    await expect(f.service.returnRevision(b.actor, randomUUID(), rid, { expectedRevision: current.revision, previousRevisionId: current.lines[0].reports![0].revisionId, action: "CORRECTION", reportedQuantity: "50", returnDispatchDate: "2026-11-03", submittedByName: "Operator", reason: "Invalid corrected return date" })).rejects.toThrow("after an active return");
  });
  it("DM-T33–35 preserves explained quantities, avoids duplicate matches, and reopens changed signed evidence on the same conflict", async () => {
    const a = await fixture(); await ack(a); const rid = await report(a, "350"); await receipt(a, "300", "20", rid); await complete(a, rid);
    let c = await detail(a); const conflictId = c.discrepancies[0]._id;
    await f.service.investigate(a.owner, randomUUID(), conflictId, { expectedRevision: c.revision, action: "EXPLAIN", note: "Counterparty explanation recorded; no quantity correction" });
    c = await detail(a); expect(c.lines[0].position!.outstanding).toBe("180"); expect(c.discrepancies[0].status).toBe("EXPLAINED");
    const historyCount = c.discrepancyEvents.length;
    await complete(a, rid); await complete(a, rid); c = await detail(a);
    expect(c.discrepancyEvents.length).toBe(historyCount); expect(c.discrepancies[0].status).toBe("EXPLAINED");
    await f.service.metadata(a.owner, randomUUID(), a.id, a.lineId, { expectedRevision: c.revision, unitMaterialValue: "300", reason: "Correct unit valuation only" });
    c = await detail(a); expect(c.discrepancies[0]).toMatchObject({ status: "EXPLAINED", quantity: "30", estimatedValue: "9000.00" });
    expect(c.timeline.filter(e => e.action === "RETURN_FIRST_MUTUAL_MATCH").length).toBe(0);
    await f.service.returnRevision(a.actor, randomUUID(), rid, { expectedRevision: c.revision, previousRevisionId: c.lines[0].reports![0].revisionId, action: "CORRECTION", reportedQuantity: "310", returnDispatchDate: "2026-11-02", submittedByName: "Operator", reason: "Corrected workshop claim creates ten excess received" });
    c = await detail(a); expect(c.discrepancies[0]).toMatchObject({ _id: conflictId, status: "REOPENED", quantity: "10" }); expect(c.discrepancyEvents.some(e => e.evidence?.quantity === "30")).toBe(true);
  });
  it("DM-T23/INV-33 reconciles a corrected claim without a new receipt and records each first mutual subject once", async () => {
    const a = await fixture(); await ack(a); const rid = await report(a, "350"), root = await receipt(a, "300", "20", rid); await complete(a, rid); let c = await detail(a);
    await f.service.returnRevision(a.actor, randomUUID(), rid, { expectedRevision: c.revision, previousRevisionId: c.lines[0].reports![0].revisionId, action: "CORRECTION", reportedQuantity: "320", returnDispatchDate: "2026-11-02", submittedByName: "Operator", reason: "Correct actual returned count" });
    c = await detail(a); expect(c.lines[0].position!.outstanding).toBe("180"); expect(c.discrepancies[0].status).toBe("RECONCILED");
    expect(c.reportHistory.map(r => r.claimedQty)).toEqual(["350", "320"]); expect(c.timeline.filter(e => e.action === "RETURN_FIRST_MUTUAL_MATCH").length).toBe(1);
    const r = c.lines[0].receipts!.find(r => r.id === root)!;
    await f.service.correctReceipt(a.owner, randomUUID(), a.id, root, { expectedRevision: c.revision, targetEventId: r.tipId, correctedAcceptedQuantity: "280", correctedRejectedQuantity: "20", rejectionReason: "Fixture defect", receiptDate: "2026-11-03", reason: "Count corrected" });
    await complete(a, rid); c = await detail(a); expect(c.discrepancies[0].status).toBe("REOPENED");
    const updated = c.lines[0].receipts![0];
    await f.service.correctReceipt(a.owner, randomUUID(), a.id, root, { expectedRevision: c.revision, targetEventId: updated.tipId, correctedAcceptedQuantity: "300", correctedRejectedQuantity: "20", rejectionReason: "Fixture defect", receiptDate: "2026-11-03", reason: "Verified recount" });
    c = await detail(a); expect(c.timeline.filter(e => e.action === "RETURN_FIRST_MUTUAL_MATCH").length).toBe(1); expect(c.timeline.filter(e => e.action === "ACK_FIRST_MUTUAL_MATCH").length).toBe(1);
  });
  it("DM-T20/21 appends corrections and reclassifications but rejects stale tips and invalid downstream balances", async () => {
    const a = await fixture(), root = await receipt(a, "300"); await receipt(a, "180"); let c = await detail(a);
    await expect(f.service.correctDispatch(a.owner, randomUUID(), a.id, a.lineId, { expectedRevision: c.revision, targetEventId: c.lines[0].dispatchTipId, correctedQuantity: "470", reason: "Invalid dispatch correction" })).rejects.toThrow("exceed dispatch");
    const before = await detail(a), r = c.lines[0].receipts!.find(r => r.id === root)!;
    await expect(f.service.correctReceipt(a.owner, randomUUID(), a.id, root, { expectedRevision: c.revision, targetEventId: r.tipId, correctedAcceptedQuantity: "321", correctedRejectedQuantity: "0", receiptDate: "2026-11-03", reason: "Over-return correction" })).rejects.toThrow("exceed dispatch");
    expect((await detail(a)).revision).toBe(before.revision);
    await f.service.correctReceipt(a.owner, randomUUID(), a.id, root, { expectedRevision: c.revision, targetEventId: r.tipId, correctedAcceptedQuantity: "290", correctedRejectedQuantity: "10", rejectionReason: "Quality reclassification", receiptDate: "2026-11-03", reason: "Classify received rejects" });
    c = await detail(a); expect(c.lines[0].position).toMatchObject({ outstanding: "20", accepted: "470", rejected: "10" });
    await expect(f.service.correctReceipt(a.owner, randomUUID(), a.id, root, { expectedRevision: c.revision, targetEventId: r.tipId, correctedAcceptedQuantity: "280", correctedRejectedQuantity: "0", receiptDate: "2026-11-03", reason: "Stale receipt branch" })).rejects.toThrow("Receipt changed");
    expect(c.movementHistory.filter(e => e.rootEventId === root).length).toBe(2);
  });
  it("explicit dispute survives a changed claim until a reasoned reclassification", async () => {
    const a = await fixture(), rid = await report(a, "50"); let c = await detail(a);
    await f.service.inspect(a.owner, randomUUID(), a.id, rid, { expectedRevision: c.revision, reportRevisionId: c.lines[0].reports![0].revisionId, inspectionState: "INCOMPLETE", explicitlyDisputed: true, inspectionDate: "2026-11-03", reason: "Shipment reference disputed" });
    c = await detail(a);
    await f.service.returnRevision(a.actor, randomUUID(), rid, { expectedRevision: c.revision, previousRevisionId: c.lines[0].reports![0].revisionId, action: "CORRECTION", reportedQuantity: "40", returnDispatchDate: "2026-11-02", submittedByName: "Operator", reason: "Claim corrected" });
    c = await detail(a); expect(c.lines[0].position!.returnStates[0].status).toBe("DISPUTED");
    const input = { expectedRevision: c.revision, reportRevisionId: c.lines[0].reports![0].revisionId, inspectionState: "INCOMPLETE", explicitlyDisputed: false, inspectionDate: "2026-11-03" };
    await expect(f.service.inspect(a.owner, randomUUID(), a.id, rid, input)).rejects.toThrow("reason is required");
    await f.service.inspect(a.owner, randomUUID(), a.id, rid, { ...input, reason: "Shipment now identified; counting reopened" });
    c = await detail(a); expect(c.discrepancies[0].condition).toBe("PENDING_REVIEW"); expect(c.lines[0].position!.outstanding).toBe("500");
  });
  it("DM-T31 retains legitimate returns for an archived workshop", async () => {
    const a = await fixture();
    await f.service.workshopStatus(a.owner, randomUUID(), a.actor.workshopId, "INACTIVE");
    await ack(a); const rid = await report(a, "100"); await receipt(a, "100", "0", rid);
    expect((await detail(a)).lines[0].position!.outstanding).toBe("400");
  });
  it("atomic replacement revokes the old grant only after a successful parent revision check", async () => {
    const a = await fixture(); let c = await detail(a);
    await expect(f.service.issueGrant(a.owner, randomUUID(), a.id, { expectedRevision: "1", replaceGrantId: a.actor.grantId })).rejects.toThrow("Refresh before submitting");
    expect(await f.service.read(a.actor, async () => true)).toBe(true);
    const operation = randomUUID(), input = { expectedRevision: c.revision, replaceGrantId: a.actor.grantId };
    const replacement = await f.service.issueGrant(a.owner, operation, a.id, input);
    await expect(f.service.read(a.actor, async () => true)).rejects.toThrow("expired or been revoked");
    const replay = await f.service.issueGrant(a.owner, operation, a.id, input); expect("shareUrl" in replay).toBe(false);
    const record = await f.service.read(a.owner, r => r.one("idempotency_records", { idempotencyKey: operation }));
    expect(JSON.stringify(record)).not.toContain(new URL(replacement.shareUrl as string).hash.slice(7));
    c = await detail(a); expect(c.grants.find(g => g.grantId === a.actor.grantId)!.revoked).toBe(true);
  });
  it("DM-T37/42 separates material units and deterministically folds shuffled effective histories", async () => {
    const a = await fixture(true); await ack(a); const rid = await report(a, "50"); await receipt(a, "40", "0", rid); await complete(a, rid);
    const root = (await detail(a)).lines[0].receipts![0];
    await f.service.correctReceipt(a.owner, randomUUID(), a.id, root.id, { expectedRevision: (await detail(a)).revision, targetEventId: root.tipId, correctedAcceptedQuantity: "30", correctedRejectedQuantity: "0", receiptDate: "2026-11-03", reason: "Correct count" });
    const raw = await f.service.read(a.owner, async r => { const c = (await r.one("challans", { _id: a.id }))!; return loadEvidence(r, c); });
    const line = raw.lines.find(l => l._id === a.lineId)!;
    const forward = foldEvidence(line, raw.movements, raw.acknowledgements, raw.reports, raw.inspections, raw.allocations);
    const reverse = foldEvidence(line, raw.movements.slice().reverse(), raw.acknowledgements.slice().reverse(), raw.reports.slice().reverse(), raw.inspections.slice().reverse(), raw.allocations.slice().reverse());
    expect(reverse).toEqual(forward);
    const c = await detail(a); expect(c.lines.map(l => l.position!.unit).sort()).toEqual(["KG", "PCS"]);
    await expect(f.service.receipt(a.owner, randomUUID(), a.id, { expectedRevision: c.revision, receiptDate: "2026-11-03", lines: [{ lineId: a.lineId, acceptedQuantity: "0.1", rejectedQuantity: "0" }] })).rejects.toThrow("PCS requires");
  });
  it("DM-T28/36 preserves distinct legitimate equal returns and unknown versus known-zero valuation", async () => {
    const a = await fixture(); await receipt(a, "100"); await receipt(a, "100"); let c = await detail(a);
    expect(c.lines[0].receipts!.length).toBe(2); expect(c.lines[0].position!.outstanding).toBe("300");
    await f.service.metadata(a.owner, randomUUID(), a.id, a.lineId, { expectedRevision: c.revision, unitMaterialValue: null, reason: "Value unknown" });
    c = await detail(a); expect(c.lines[0].position!.outstandingValue).toBeNull();
    await f.service.metadata(a.owner, randomUUID(), a.id, a.lineId, { expectedRevision: c.revision, unitMaterialValue: "0", reason: "Known zero valuation" });
    expect((await detail(a)).lines[0].position!.outstandingValue).toBe("0.00");
  });
  it("DM-T32/40/41 protects human confirmation, closure and explicit reopening history", async () => {
    const a = await fixture();
    await expect(f.service.confirm({ ...a.owner, kind: "MCP" } as never as Actor, randomUUID(), a.id, { expectedRevision: (await detail(a)).revision })).rejects.toThrow("Manufacturer access");
    await receipt(a, "500"); let c = await detail(a);
    await expect(f.service.lifecycle(a.owner, randomUUID(), a.id, "close", { expectedRevision: c.revision })).rejects.toThrow("Closure requires");
    await ack(a); const rid = await report(a, "500"); c = await detail(a);
    await f.service.allocate(a.owner, randomUUID(), a.id, c.lines[0].receipts![0].id, { expectedRevision: c.revision, action: "LINK", reportLineId: rid, reason: "Complete independent reconciliation" });
    c = await detail(a); await f.service.lifecycle(a.owner, randomUUID(), a.id, "close", { expectedRevision: c.revision });
    c = await detail(a); expect(c.lifecycle).toBe("CLOSED");
    await expect(f.service.returnReport(a.actor, randomUUID(), { expectedRevision: c.revision, submittedByName: "Operator", returnDispatchDate: "2026-11-03", lines: [{ lineId: a.lineId, reportedQuantity: "1" }] })).rejects.toThrow("current challan state");
    await f.service.lifecycle(a.owner, randomUUID(), a.id, "reopen", { expectedRevision: c.revision, reason: "Manufacturer requested review" });
    c = await detail(a); expect(c.lifecycle).toBe("ACTIVE"); expect(c.timeline.filter(e => e.action === "CHALLAN_REOPEN").length).toBe(1); expect(c.timeline.filter(e => e.action === "CHALLAN_REOPENED_BY_CORRECTION").length).toBe(0); expect(c.closedAt).toBeDefined();
  });
});
