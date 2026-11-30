import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { installSchema } from "../scripts/db/schema";
import { inspectSchema } from "../src/infrastructure/db/repositories/schema";
import { MaterialPlatform } from "../src/modules/platform/operations";
import { challanDetail, portalDetail } from "../src/modules/platform/queries";
import { identityLookup } from "../src/infrastructure/db/repositories/platform";
import type { Actor } from "../src/modules/platform/model";
import { verifyRuntimeRole, POOL_OPTIONS } from "../src/infrastructure/db/pool";
import { cleanupFixtureTenants } from "./helpers/fixture-cleanup";

const runtimeMode = Boolean(process.env.TEST_RUNTIME_MONGODB_URI);
const uri = process.env.TEST_RUNTIME_MONGODB_URI ?? process.env.TEST_MONGODB_URI ?? process.env.MIGRATION_MONGODB_URI;
describe.skipIf(!uri)("real replica-set platform transactions (isolated synthetic database)", () => {
  const runId = randomUUID();
  const dbName = runtimeMode ? process.env.TEST_DB_NAME! : `mrap_test_${runId.replaceAll("-", "").slice(0, 24)}`;
  const orgIds = new Set<string>(), userIds = new Set<string>();
  let client: MongoClient, service: MaterialPlatform;
  let owner: Extract<Actor, { kind: "MANUFACTURER" }>, other: Extract<Actor, { kind: "MANUFACTURER" }>;
  let workshopId: string;
  beforeAll(async () => {
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    client = await new MongoClient(uri!, POOL_OPTIONS).connect();
    const db = client.db(dbName);
    if (runtimeMode) await verifyRuntimeRole(client, dbName);
    else { await installSchema(db); await installSchema(db); }
    expect(await inspectSchema(db)).toEqual([]);
    service = new MaterialPlatform(db, client);
    async function org(subject: string) {
      subject = `integration:${runId}:${subject}`;
      const organization = await service.onboard("https://integration.example.test", subject, { name: "Synthetic integration fixture", ownerName: "Test owner" });
      orgIds.add(organization.orgId);
      const session = client.startSession();
      try {
        const m = (await identityLookup(db, "https://integration.example.test", subject, session))!;
        userIds.add(m.userId);
        return { kind: "MANUFACTURER" as const, userId: m.userId, orgId: m.orgId, membershipId: m._id };
      } finally { await session.endSession(); }
    }
    owner = await org("manufacturer-A"); other = await org("manufacturer-B");
    workshopId = (await service.saveWorkshop(owner, randomUUID(), { name: "Synthetic Platers", processingType: "Electroplating" })).workshopId as string;
  });
  afterAll(async () => {
    if (client) {
      try {
        if (runtimeMode) await cleanupFixtureTenants(process.env.TEST_CLEANUP_MONGODB_URI!, dbName, orgIds, userIds, "https://integration.example.test", `integration:${runId}:`);
        else {
          if (!/^mrap_test_[a-f0-9]{24}$/.test(dbName)) throw new Error("Unsafe cleanup target.");
          await client.db(dbName).dropDatabase();
        }
      } finally { await client.close(); }
    }
  });
  const detail = (id: string) => service.read(owner, r => challanDetail(r, id));
  async function fresh() {
    const draft = await service.saveDraft(owner, randomUUID(), { reference: `TEST-${randomUUID()}`, workshopId, challanDate: "2026-11-01", dispatchDate: "2026-11-01", dispatchSource: "PRINCIPAL_PREMISES", lines: [{ materialName: "Steel brackets", quantity: "500", unit: "PCS", category: "INPUT", unitMaterialValue: "150" }] });
    const id = draft.challanId as string;
    await service.confirm(owner, randomUUID(), id, { expectedRevision: "1" });
    const grant = await service.issueGrant(owner, randomUUID(), id, { expectedRevision: "2" });
    const actor: Extract<Actor, { kind: "WORKSHOP" }> = { kind: "WORKSHOP", grantId: grant.grantId as string, challanId: id, workshopId, orgId: owner.orgId };
    return { id, actor, lineId: (await detail(id)).lines[0].lineId };
  }
  it("persists the golden workflow, independent claims and discrepancy reconciliation history", async () => {
    const f = await fresh();
    await service.acknowledge(f.actor, randomUUID(), { expectedRevision: (await detail(f.id)).revision, submittedByName: "Workshop operator", receiptDate: "2026-11-01", lines: [{ lineId: f.lineId, receivedQuantity: "500" }] });
    const claim = await service.returnReport(f.actor, randomUUID(), { expectedRevision: (await detail(f.id)).revision, submittedByName: "Workshop operator", returnDispatchDate: "2026-11-02", returnReference: "RET-001", lines: [{ lineId: f.lineId, reportedQuantity: "350" }] });
    let c = await detail(f.id);
    expect(c.lines[0].position).toMatchObject({ outstanding: "500", pending: "350", workshopRemaining: "150" });
    const reportLineId = (claim.reportLineIds as string[])[0];
    await service.receipt(owner, randomUUID(), f.id, { expectedRevision: c.revision, receiptDate: "2026-11-03", lines: [{ lineId: f.lineId, reportLineId, acceptedQuantity: "300", rejectedQuantity: "20", rejectionReason: "Surface finish" }] });
    c = await detail(f.id);
    expect(c.lines[0].position).toMatchObject({ outstanding: "180", pending: "30", conflicts: [] });
    await service.inspect(owner, randomUUID(), f.id, reportLineId, { expectedRevision: c.revision, reportRevisionId: c.lines[0].reports![0].revisionId, inspectionState: "COMPLETE", explicitlyDisputed: false, inspectionDate: "2026-11-03" });
    c = await detail(f.id);
    expect(c.discrepancies).toMatchObject([{ quantity: "30", estimatedValue: "4500.00", status: "OPEN" }]);
    await service.receipt(owner, randomUUID(), f.id, { expectedRevision: c.revision, receiptDate: "2026-11-04", lines: [{ lineId: f.lineId, reportLineId, acceptedQuantity: "30", rejectedQuantity: "0" }] });
    c = await detail(f.id);
    expect(c.lines[0].position).toMatchObject({ outstanding: "150", outstandingValue: "22500.00" });
    expect(c.discrepancies[0].status).toBe("RECONCILED");
    expect(c.discrepancyEvents.map(e => e.status)).toContain("OPEN");
    expect(c.discrepancyEvents.map(e => e.status)).toContain("RECONCILED");
    const safe = JSON.stringify(portalDetail(c));
    for (const privateKey of ["unitMaterialValue", "estimatedValue", "tokenDigestSha256", "movementHistory", "outstandingValue", "metadata"]) expect(safe.includes(privateKey)).toBe(false);
  });
  it("rolls back a receipt, projection, audit and idempotency outcome when over-return would occur", async () => {
    const f = await fresh();
    const before = await detail(f.id), operation = randomUUID();
    await expect(service.receipt(owner, operation, f.id, { expectedRevision: before.revision, receiptDate: "2026-11-02", lines: [{ lineId: f.lineId, acceptedQuantity: "501", rejectedQuantity: "0" }] })).rejects.toThrow("exceed dispatch");
    const after = await detail(f.id);
    expect(after.revision).toBe(before.revision);
    expect(after.movementHistory.length).toBe(before.movementHistory.length);
    expect(after.timeline.length).toBe(before.timeline.length);
    expect(await service.read(owner, r => r.one("idempotency_records", { idempotencyKey: operation }))).toBeNull();
  });
  it("replays a committed command once, rejects a changed payload and preserves partial-return identity", async () => {
    const f = await fresh(), operation = randomUUID();
    const input = { expectedRevision: (await detail(f.id)).revision, receiptDate: "2026-11-02", lines: [{ lineId: f.lineId, acceptedQuantity: "10", rejectedQuantity: "0" }] };
    await service.receipt(owner, operation, f.id, input);
    const replay = await service.receipt(owner, operation, f.id, input);
    expect(replay.replayed).toBe(true);
    expect((await detail(f.id)).lines[0].position!.outstanding).toBe("490");
    await expect(service.receipt(owner, operation, f.id, { ...input, receiptDate: "2026-11-03" })).rejects.toThrow("different input");
  });
  it("serializes simultaneous receipts and prevents a stale request from overspending balance", async () => {
    const f = await fresh(), expectedRevision = (await detail(f.id)).revision;
    const input = { expectedRevision, receiptDate: "2026-11-02", lines: [{ lineId: f.lineId, acceptedQuantity: "300", rejectedQuantity: "0" }] };
    const results = await Promise.allSettled([service.receipt(owner, randomUUID(), f.id, input), service.receipt(owner, randomUUID(), f.id, input)]);
    expect(results.filter(r => r.status === "fulfilled").length).toBe(1);
    expect((await detail(f.id)).lines[0].position!.outstanding).toBe("200");
  });
  it("denies cross-tenant records and forbids workshop ledger mutations", async () => {
    const f = await fresh();
    await expect(service.read(other, r => challanDetail(r, f.id))).rejects.toThrow("unavailable");
    await expect(service.receipt(f.actor, randomUUID(), f.id, {})).rejects.toThrow("Manufacturer access");
  });
  it("denies workshop retries after revocation and never replays link secrets", async () => {
    const f = await fresh();
    const operation = randomUUID(), input = { expectedRevision: (await detail(f.id)).revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: f.lineId, reportedQuantity: "10" }] };
    await service.returnReport(f.actor, operation, input);
    await service.revokeGrant(owner, randomUUID(), f.id, f.actor.grantId, { expectedRevision: (await detail(f.id)).revision });
    await expect(service.returnReport(f.actor, operation, input)).rejects.toThrow("expired or been revoked");
    const key = randomUUID(), payload = { expectedRevision: (await detail(f.id)).revision };
    await service.issueGrant(owner, key, f.id, payload);
    const replay = await service.issueGrant(owner, key, f.id, payload);
    expect("shareUrl" in replay).toBe(false);
  });
  it("preserves draft lines and other headers when editing a single draft field", async () => {
    const draft = await service.saveDraft(owner, randomUUID(), { reference: "PARTIAL-EDIT", workshopId, lines: [{ materialName: "Bracket", quantity: "1", unit: "PCS" }] });
    await service.saveDraft(owner, randomUUID(), { expectedRevision: "1", reference: "UPDATED-EDIT" }, draft.challanId as string);
    const c = await detail(draft.challanId as string);
    expect(c.lines.length).toBe(1); expect(c.workshopId).toBe(workshopId); expect(c.reference).toBe("UPDATED-EDIT");
  });
  it("keeps a disputed shortage under review when a workshop correction invalidates the inspection basis", async () => {
    const f = await fresh();
    const report = await service.returnReport(f.actor, randomUUID(), { expectedRevision: (await detail(f.id)).revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: f.lineId, reportedQuantity: "50" }] });
    const reportId = (report.reportLineIds as string[])[0];
    let c = await detail(f.id);
    await service.inspect(owner, randomUUID(), f.id, reportId, { expectedRevision: c.revision, reportRevisionId: c.lines[0].reports![0].revisionId, inspectionState: "COMPLETE", explicitlyDisputed: false, inspectionDate: "2026-11-03", reason: "Count complete: no delivery received" });
    c = await detail(f.id);
    expect(c.discrepancies[0].quantity).toBe("50");
    await service.returnRevision(f.actor, randomUUID(), reportId, { expectedRevision: c.revision, previousRevisionId: c.lines[0].reports![0].revisionId, action: "CORRECTION", reportedQuantity: "70", returnDispatchDate: "2026-11-02", submittedByName: "Operator", reason: "Dispatch count corrected" });
    c = await detail(f.id);
    expect(c.discrepancies[0]).toMatchObject({ quantity: "70", condition: "PENDING_REVIEW", status: "OPEN" });
    expect(c.lines[0].reports![0].inspectionStale).toBe(true);
    expect(c.lines[0].position!.outstanding).toBe("500");
  });
  it("appends receipt reversal and unlinks its root while retaining original confirmed evidence", async () => {
    const f = await fresh();
    const report = await service.returnReport(f.actor, randomUUID(), { expectedRevision: (await detail(f.id)).revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: f.lineId, reportedQuantity: "20" }] });
    const reportId = (report.reportLineIds as string[])[0];
    await service.receipt(owner, randomUUID(), f.id, { expectedRevision: (await detail(f.id)).revision, receiptDate: "2026-11-03", lines: [{ lineId: f.lineId, reportLineId: reportId, acceptedQuantity: "20", rejectedQuantity: "0" }] });
    let c = await detail(f.id);
    const root = c.lines[0].receipts![0];
    await service.correctReceipt(owner, randomUUID(), f.id, root.id, { expectedRevision: c.revision, targetEventId: root.tipId, correctedAcceptedQuantity: "0", correctedRejectedQuantity: "0", receiptDate: "2026-11-03", reason: "Receipt was recorded against the wrong delivery" });
    c = await detail(f.id);
    expect(c.lines[0].position!.outstanding).toBe("500");
    expect(c.lines[0].receipts![0].reportId).toBeUndefined();
    expect(c.movementHistory.filter(e => e.rootEventId === root.id).length).toBe(2);
  });
  it("guards closure, rejects full confirmed cancellation and reopens after a valid correction", async () => {
    const f = await fresh();
    let c = await detail(f.id);
    await expect(service.lifecycle(owner, randomUUID(), f.id, "close", { expectedRevision: c.revision })).rejects.toThrow("Closure requires");
    await expect(service.correctDispatch(owner, randomUUID(), f.id, f.lineId, { expectedRevision: c.revision, targetEventId: c.lines[0].dispatchTipId, correctedQuantity: "0", reason: "Wrong dispatch" })).rejects.toThrow("positive");
    await service.acknowledge(f.actor, randomUUID(), { expectedRevision: c.revision, submittedByName: "Operator", receiptDate: "2026-11-01", lines: [{ lineId: f.lineId, receivedQuantity: "500" }] });
    const report = await service.returnReport(f.actor, randomUUID(), { expectedRevision: (await detail(f.id)).revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: f.lineId, reportedQuantity: "500" }] });
    await service.receipt(owner, randomUUID(), f.id, { expectedRevision: (await detail(f.id)).revision, receiptDate: "2026-11-03", lines: [{ lineId: f.lineId, reportLineId: (report.reportLineIds as string[])[0], acceptedQuantity: "500", rejectedQuantity: "0" }] });
    await service.lifecycle(owner, randomUUID(), f.id, "close", { expectedRevision: (await detail(f.id)).revision });
    c = await detail(f.id); expect(c.lifecycle).toBe("CLOSED");
    const r = c.lines[0].receipts![0];
    await service.correctReceipt(owner, randomUUID(), f.id, r.id, { expectedRevision: c.revision, targetEventId: r.tipId, correctedAcceptedQuantity: "490", correctedRejectedQuantity: "0", receiptDate: "2026-11-03", reason: "Count corrected after review" });
    c = await detail(f.id); expect(c.lifecycle).toBe("ACTIVE"); expect(c.lines[0].position!.outstanding).toBe("10");
  });
});
