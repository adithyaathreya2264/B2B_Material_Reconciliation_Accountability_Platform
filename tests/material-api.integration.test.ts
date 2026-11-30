import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { WorkflowFixture, type Owner } from "./helpers/workflow-fixture";
import { createMaterialApi } from "../src/infrastructure/http/material-api";
import { cookieName, signPortalSession, verifyPortalSession } from "../src/infrastructure/workshop-session";
import { AppError } from "../src/modules/platform/errors";

describe.skipIf(!process.env.TEST_RUNTIME_MONGODB_URI)("IMP-14 real-Atlas HTTP adapter contracts", () => {
  const f = new WorkflowFixture(), owners = new Map<string, Owner>(), cookieWrites = new Map<string, string>();
  let api: ReturnType<typeof createMaterialApi>;
  beforeAll(async () => {
    await f.open();
    const actor = (request: Request) => {
      const owner = owners.get(request.headers.get("authorization") ?? "");
      if (!owner) throw new AppError("AUTHENTICATION_REQUIRED", "Please sign in.", 401);
      return owner;
    };
    // Only the verified manufacturer identity and Next cookie-writing ports are fixtures.
    // Requests, DTOs, crypto, grants, authorization, services and persistence are real.
    api = createMaterialApi({
      platform: async () => f.service,
      identity: async request => f.identities.get(actor(request).userId)!,
      manufacturer: async (_optional, request) => actor(request),
      workshopActor: async (grantId, request) => {
        const entries = new Map((request.headers.get("cookie") ?? "").split(";").filter(Boolean).map(s => { const i = s.indexOf("="); return [s.slice(0, i).trim(), s.slice(i + 1)]; }));
        const workshop = verifyPortalSession(entries.get(cookieName(grantId)), grantId);
        await f.service.read(workshop, async () => null);
        return workshop;
      },
      setPortalCookie: async (grantId, session, secure) => {
        expect(session.maxAge).toBeGreaterThan(0); expect(session.maxAge).toBeLessThanOrEqual(8 * 3600); expect(secure).toBe(false);
        cookieWrites.set(cookieName(grantId), session.value);
      },
    });
  });
  afterAll(async () => { vi.restoreAllMocks(); await f.close(); });
  async function owner(label: string) { const o = await f.owner(label); owners.set(`Bearer fixture:${o.userId}`, o); return o; }
  async function call(method: string, path: string, data?: unknown, options: { owner?: Owner; cookie?: string; key?: string; origin?: string; raw?: string } = {}) {
    const headers: Record<string, string> = { "Content-Type": "application/json", Origin: options.origin ?? "http://localhost:3000", "Idempotency-Key": options.key ?? randomUUID() };
    if (options.owner) headers.Authorization = `Bearer fixture:${options.owner.userId}`;
    if (options.cookie) headers.Cookie = options.cookie;
    const request = new Request(`http://localhost:3000/api/v1/${path}`, { method, headers, ...(method === "GET" ? {} : { body: options.raw ?? JSON.stringify(data ?? {}) }) });
    const response = await api(request, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
    return { status: response.status, payload: await response.json(), headers: response.headers };
  }
  async function exchange(token: string) {
    const result = await call("POST", "workshop-portal/exchange", { token });
    expect(result.status).toBe(200);
    const name = cookieName(result.payload.data.grantId);
    return { cookie: `${name}=${cookieWrites.get(name)}`, grantId: result.payload.data.grantId as string };
  }
  async function detail(o: Owner, id: string) { const r = await call("GET", `challans/${id}`, undefined, { owner: o }); expect(r.status).toBe(200); return r.payload.data; }
  it("API-T02/07/09 runs the complete persisted golden fixture through Requests and responses", async () => {
    const o = await owner("api-golden");
    const w = await call("POST", "workshops", { name: "Golden workshop", processingType: "Plating" }, { owner: o }); expect(w.status).toBe(201);
    const draft = await call("POST", "challans", { reference: `GOLD-${randomUUID()}`, workshopId: w.payload.data.workshopId, challanDate: "2026-11-01", dispatchDate: "2026-11-01", dispatchSource: "PRINCIPAL_PREMISES", notes: "Private golden note", lines: [{ materialName: "Steel brackets", quantity: "500", unit: "PCS", category: "INPUT", unitMaterialValue: "150" }] }, { owner: o });
    expect(draft.status).toBe(201); expect(draft.payload.data.validationIssues).toEqual([]); expect(draft.payload.data.appUrl).toContain("/challans/");
    const id = draft.payload.data.challanId; let c = await detail(o, id);
    expect(c.movementHistory).toEqual([]);
    expect((await call("PATCH", `challans/${id}`, { expectedRevision: c.revision, notes: "Reviewed draft" }, { owner: o })).status).toBe(200);
    c = await detail(o, id);
    expect((await call("POST", `challans/${id}/confirm`, { expectedRevision: c.revision }, { owner: o })).status).toBe(200);
    c = await detail(o, id); const lineId = c.lines[0].lineId;
    const grant = await call("POST", `challans/${id}/access-links`, { expectedRevision: c.revision }, { owner: o }); expect(grant.status).toBe(201);
    const portal = await exchange(new URL(grant.payload.data.shareUrl).hash.slice(7));
    c = await detail(o, id);
    const ack = await call("POST", `workshop-portal/${portal.grantId}/acknowledgements`, { expectedRevision: c.revision, submittedByName: "Synthetic operator", receiptDate: "2026-11-01", lines: [{ lineId, receivedQuantity: "500" }] }, { cookie: portal.cookie }); expect(ack.status).toBe(201);
    c = await detail(o, id);
    const report = await call("POST", `workshop-portal/${portal.grantId}/return-reports`, { expectedRevision: c.revision, submittedByName: "Synthetic operator", returnDispatchDate: "2026-11-02", returnReference: "RET-001", lines: [{ lineId, reportedQuantity: "350" }] }, { cookie: portal.cookie }); expect(report.status).toBe(201);
    const reportId = report.payload.data.reportLineIds[0]; c = await detail(o, id);
    expect(c.lines[0].position).toMatchObject({ outstanding: "500", pending: "350", workshopRemaining: "150" });
    const receipt = await call("POST", `challans/${id}/receipts`, { expectedRevision: c.revision, receiptDate: "2026-11-03", lines: [{ lineId, reportLineId: reportId, acceptedQuantity: "300", rejectedQuantity: "20", rejectionReason: "Finish defects" }] }, { owner: o }); expect(receipt.status).toBe(201);
    c = await detail(o, id); expect(c.lines[0].position).toMatchObject({ outstanding: "180", pending: "30", conflicts: [] });
    const inspected = await call("POST", `challans/${id}/report-lines/${reportId}/inspections`, { expectedRevision: c.revision, reportRevisionId: c.lines[0].reports[0].revisionId, inspectionState: "COMPLETE", explicitlyDisputed: false, inspectionDate: "2026-11-03" }, { owner: o }); expect(inspected.status).toBe(200);
    c = await detail(o, id); expect(c.discrepancies).toMatchObject([{ quantity: "30", estimatedValue: "4500.00", status: "OPEN" }]);
    expect((await call("POST", `challans/${id}/receipts`, { expectedRevision: c.revision, receiptDate: "2026-11-04", lines: [{ lineId, reportLineId: reportId, acceptedQuantity: "30", rejectedQuantity: "0" }] }, { owner: o })).status).toBe(201);
    c = await detail(o, id); expect(c.lines[0].position).toMatchObject({ outstanding: "150", outstandingValue: "22500.00" }); expect(c.discrepancies[0].status).toBe("RECONCILED");
    const submission = await call("GET", `workshop-portal/${portal.grantId}/submissions/${report.payload.data.submissionId}`, undefined, { cookie: portal.cookie }); expect(submission.status).toBe(200);
    const safe = JSON.stringify(submission.payload); for (const secret of ["unitMaterialValue", "outstandingValue", "estimatedValue", "tokenDigest", "Reviewed draft"]) expect(safe).not.toContain(secret);
    expect(submission.headers.get("cache-control")).toBe("no-store");
    expect(c.discrepancyEvents.map((e: { status: string }) => e.status)).toContain("OPEN"); expect(c.discrepancyEvents.map((e: { status: string }) => e.status)).toContain("RECONCILED");
  });
  it("API-T01/06 denies unauthenticated, cross-tenant, privileged-field and cross-origin requests", async () => {
    const o = await owner("boundary"), other = await owner("other"), active = await f.active(o);
    expect((await call("GET", `challans/${active.id}`)).status).toBe(401);
    expect((await call("GET", `challans/${active.id}`, undefined, { owner: other })).status).toBe(404);
    const portal = await exchange(active.token), c = await detail(o, active.id);
    const body = { expectedRevision: c.revision, submittedByName: "Operator", receiptDate: "2026-11-01", lines: [{ lineId: active.lineId, receivedQuantity: "500" }], orgId: other.orgId };
    expect((await call("POST", `workshop-portal/${portal.grantId}/acknowledgements`, body, { cookie: portal.cookie })).status).toBe(422);
    expect((await call("POST", `challans/${active.id}/receipts`, {}, { owner: o, origin: "https://untrusted.example" })).status).toBe(403);
    expect((await call("POST", `challans/${active.id}/receipts`, {}, { owner: o, raw: "{" })).status).toBe(400);
    expect((await call("POST", `challans/${active.id}/confirm`, { expectedRevision: c.revision }, { owner: o, key: "not-a-uuid" })).status).toBe(400);
  });
  it("API-T03 blocks duplicate confirmation, stale writes and edits to confirmed identities", async () => {
    const o = await owner("duplicates"), active = await f.active(o), c = await detail(o, active.id);
    const draft = await call("POST", "challans", { reference: c.reference.toLowerCase(), workshopId: c.workshopId, challanDate: c.challanDate, dispatchDate: c.dispatchDate, dispatchSource: c.dispatchSource, lines: [{ materialName: "Other", quantity: "1", unit: "PCS" }] }, { owner: o });
    expect(draft.status).toBe(201); expect(draft.payload.data.warnings[0].code).toBe("DUPLICATE_CHALLAN_REFERENCE");
    expect((await call("POST", `challans/${draft.payload.data.challanId}/confirm`, { expectedRevision: "1" }, { owner: o })).status).toBe(409);
    expect((await call("PATCH", `challans/${active.id}`, { expectedRevision: c.revision, workshopId: c.workshopId }, { owner: o })).status).toBe(409);
    expect((await call("POST", `challans/${active.id}/receipts`, { expectedRevision: "1", receiptDate: "2026-11-02", lines: [{ lineId: active.lineId, acceptedQuantity: "1", rejectedQuantity: "0" }] }, { owner: o })).status).toBe(409);
    expect((await detail(o, active.id)).revision).toBe(c.revision);
  });
  it("API-T05 accepts zero acknowledgement and contradictory over-claims without changing the ledger", async () => {
    const o = await owner("claims"), a = await f.active(o), p = await exchange(a.token); let c = await detail(o, a.id);
    expect((await call("POST", `workshop-portal/${p.grantId}/acknowledgements`, { expectedRevision: c.revision, submittedByName: "Operator", receiptDate: "2026-11-01", notes: "No material counted", lines: [{ lineId: a.lineId, receivedQuantity: "0" }] }, { cookie: p.cookie })).status).toBe(201);
    c = await detail(o, a.id); expect(c.lines[0].position).toMatchObject({ outstanding: "500", workshopRemaining: "0" });
    expect((await call("POST", `workshop-portal/${p.grantId}/return-reports`, { expectedRevision: c.revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: a.lineId, reportedQuantity: "550" }] }, { cookie: p.cookie })).status).toBe(201);
    c = await detail(o, a.id); expect(c.lines[0].position).toMatchObject({ outstanding: "500", workshopPositionState: "INCONSISTENT", workshopRemaining: null });
    expect(c.discrepancies.map((d: { family: string }) => d.family)).toContain("OVER_RETURN_CLAIM");
  });
  it("API-T08 records a zero-count inspection without a zero receipt", async () => {
    const o = await owner("zero-inspection"), a = await f.active(o), p = await exchange(a.token); let c = await detail(o, a.id);
    const report = await call("POST", `workshop-portal/${p.grantId}/return-reports`, { expectedRevision: c.revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: a.lineId, reportedQuantity: "50" }] }, { cookie: p.cookie });
    const rid = report.payload.data.reportLineIds[0]; c = await detail(o, a.id);
    const inspection = { expectedRevision: c.revision, reportRevisionId: c.lines[0].reports[0].revisionId, inspectionState: "COMPLETE", explicitlyDisputed: false, inspectionDate: "2026-11-03" };
    expect((await call("POST", `challans/${a.id}/report-lines/${rid}/inspections`, inspection, { owner: o })).status).toBe(422);
    expect((await call("POST", `challans/${a.id}/report-lines/${rid}/inspections`, { ...inspection, reason: "Completed count: no shipment arrived" }, { owner: o })).status).toBe(200);
    c = await detail(o, a.id); expect(c.movementHistory.length).toBe(1); expect(c.discrepancies[0].quantity).toBe("50");
  });
  it("API-T04 enforces signed cookie integrity, grant scope, operation capabilities, expiry and revocation on retries", async () => {
    const o = await owner("grant-boundaries"), a = await f.active(o), p = await exchange(a.token);
    expect((await call("GET", `workshop-portal/${randomUUID()}/challan`, undefined, { cookie: p.cookie })).status).toBe(401);
    expect((await call("GET", `workshop-portal/${p.grantId}/challan`, undefined, { cookie: p.cookie + ".extra" })).status).toBe(401);
    await f.service.execute(o, "fixture-readonly-grant", randomUUID(), {}, async r => { await r.set("workshop_access_grants", p.grantId, { allowedOps: ["READ"] }); return {}; });
    let c = await detail(o, a.id);
    const input = { expectedRevision: c.revision, submittedByName: "Operator", receiptDate: "2026-11-01", lines: [{ lineId: a.lineId, receivedQuantity: "500" }] };
    expect((await call("POST", `workshop-portal/${p.grantId}/acknowledgements`, input, { cookie: p.cookie })).status).toBe(403);
    await f.service.execute(o, "fixture-restore-grant", randomUUID(), {}, async r => { await r.set("workshop_access_grants", p.grantId, { allowedOps: ["READ", "ACKNOWLEDGE", "REPORT_RETURN"] }); return {}; });
    const operation = randomUUID(); expect((await call("POST", `workshop-portal/${p.grantId}/acknowledgements`, input, { cookie: p.cookie, key: operation })).status).toBe(201);
    c = await detail(o, a.id);
    expect((await call("POST", `challans/${a.id}/access-links/${p.grantId}/revoke`, { expectedRevision: c.revision }, { owner: o })).status).toBe(200);
    expect((await call("POST", `workshop-portal/${p.grantId}/acknowledgements`, input, { cookie: p.cookie, key: operation })).status).toBe(401);
    const expired = await f.active(o);
    const g = await f.service.read(o, r => r.one("workshop_access_grants", { _id: expired.actor.grantId }));
    const signed = signPortalSession(g!);
    await f.service.execute(o, "fixture-expire-grant", randomUUID(), {}, async r => { await r.set("workshop_access_grants", g!._id, { expiresAt: new Date(Date.now() - 1000) }); return {}; });
    expect((await call("GET", `workshop-portal/${g!._id}/challan`, undefined, { cookie: `${cookieName(g!._id)}=${signed.value}` })).status).toBe(401);
  });
  it("API-T10/11 allows only one incompatible concurrent receipt and supports safe successful replay", async () => {
    const o = await owner("concurrency"), a = await f.active(o, "100"), c = await detail(o, a.id);
    const make = (q: string) => ({ expectedRevision: c.revision, receiptDate: "2026-11-02", lines: [{ lineId: a.lineId, acceptedQuantity: q, rejectedQuantity: "0" }] });
    const results = await Promise.all([call("POST", `challans/${a.id}/receipts`, make("80"), { owner: o }), call("POST", `challans/${a.id}/receipts`, make("60"), { owner: o })]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const current = await detail(o, a.id), operation = randomUUID(), input = { ...make("1"), expectedRevision: current.revision };
    const one = await call("POST", `challans/${a.id}/receipts`, input, { owner: o, key: operation });
    const replay = await call("POST", `challans/${a.id}/receipts`, input, { owner: o, key: operation });
    expect(one.status).toBe(201); expect(replay.payload.data.replayed).toBe(true); expect(replay.payload.data.receiptIds).toEqual(one.payload.data.receiptIds);
    expect((await call("POST", `challans/${a.id}/receipts`, { ...input, receiptDate: "2026-11-03" }, { owner: o, key: operation })).status).toBe(409);
  });
  it("API-T12 rejects cross-material allocations with rollback of the already-staged receipt", async () => {
    const o = await owner("allocation-boundary"), a = await f.active(o, "500", "PCS", true), p = await exchange(a.token); let c = await detail(o, a.id);
    const report = await call("POST", `workshop-portal/${p.grantId}/return-reports`, { expectedRevision: c.revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: a.lineId, reportedQuantity: "10" }] }, { cookie: p.cookie });
    c = await detail(o, a.id);
    const result = await call("POST", `challans/${a.id}/receipts`, { expectedRevision: c.revision, receiptDate: "2026-11-03", lines: [{ lineId: c.lines[1].lineId, reportLineId: report.payload.data.reportLineIds[0], acceptedQuantity: "1", rejectedQuantity: "0" }] }, { owner: o });
    expect(result.status).toBe(422); const after = await detail(o, a.id); expect(after.revision).toBe(c.revision); expect(after.movementHistory.length).toBe(c.movementHistory.length);
  });
  it("API-T16 rolls back failures after projection updates and before required audit completion", async () => {
    const o = await owner("faults"), a = await f.active(o); let c = await detail(o, a.id);
    for (const fault of ["audit", "projection"] as const) {
      const operation = randomUUID();
      const original = f.service.synchronize.bind(f.service);
      const spy = fault === "audit" ? vi.spyOn(f.service, "audit").mockRejectedValueOnce(new Error("Private injected audit fault")) : vi.spyOn(f.service, "synchronize").mockImplementationOnce(async (...args) => { await original(...args); throw new Error("Private injected projection fault"); });
      try {
        const result = await call("POST", `challans/${a.id}/receipts`, { expectedRevision: c.revision, receiptDate: "2026-11-02", lines: [{ lineId: a.lineId, acceptedQuantity: "10", rejectedQuantity: "0" }] }, { owner: o, key: operation });
        expect(result.status).toBe(500); expect(JSON.stringify(result.payload)).not.toContain("Private injected");
      } finally { spy.mockRestore(); }
      const after = await detail(o, a.id); expect(after.revision).toBe(c.revision); expect(after.movementHistory.length).toBe(c.movementHistory.length); expect(after.timeline.length).toBe(c.timeline.length);
      expect(await f.service.read(o, r => r.one("idempotency_records", { idempotencyKey: operation }))).toBeNull(); c = after;
    }
  });
  it("API bounded list contracts reject invalid filters and bind cursors to the tenant/query", async () => {
    const o = await owner("pagination"), other = await owner("pagination-other");
    for (const name of ["One", "Two", "Three"]) await f.service.saveWorkshop(o, randomUUID(), { name, processingType: "Plating" });
    const first = await call("GET", "workshops?limit=1&status=ACTIVE", undefined, { owner: o });
    expect(first.payload.data.length).toBe(1); expect(first.payload.meta.hasMore).toBe(true);
    const cursor = first.payload.meta.nextCursor;
    const second = await call("GET", `workshops?limit=1&status=ACTIVE&cursor=${cursor}`, undefined, { owner: o });
    expect(second.status).toBe(200); expect(second.payload.data[0]._id).not.toBe(first.payload.data[0]._id);
    expect((await call("GET", `workshops?limit=1&status=ACTIVE&cursor=${cursor}`, undefined, { owner: other })).status).toBe(400);
    expect((await call("GET", `workshops?limit=1&status=INACTIVE&cursor=${cursor}`, undefined, { owner: o })).status).toBe(400);
    expect((await call("GET", "workshops?status=ADMIN", undefined, { owner: o })).status).toBe(400);
  });
  it("API-T12 appends receipt corrections, unlinks allocations and persists report withdrawal through the routes", async () => {
    const o = await owner("api-corrections"), a = await f.active(o), p = await exchange(a.token); let c = await detail(o, a.id);
    const report = await call("POST", `workshop-portal/${p.grantId}/return-reports`, { expectedRevision: c.revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: a.lineId, reportedQuantity: "100" }] }, { cookie: p.cookie });
    const rid = report.payload.data.reportLineIds[0]; c = await detail(o, a.id);
    const received = await call("POST", `challans/${a.id}/receipts`, { expectedRevision: c.revision, receiptDate: "2026-11-03", lines: [{ lineId: a.lineId, reportLineId: rid, acceptedQuantity: "100", rejectedQuantity: "0" }] }, { owner: o });
    const root = received.payload.data.receiptIds[0]; c = await detail(o, a.id);
    expect((await call("POST", `challans/${a.id}/receipts/${root}/corrections`, { expectedRevision: c.revision, targetEventId: c.lines[0].receipts[0].tipId, correctedAcceptedQuantity: "80", correctedRejectedQuantity: "0", receiptDate: "2026-11-03", reason: "Correct count" }, { owner: o })).status).toBe(200);
    c = await detail(o, a.id);
    const withdrawal = { expectedRevision: c.revision, previousRevisionId: c.lines[0].reports[0].revisionId, action: "WITHDRAWAL", returnDispatchDate: "2026-11-02", submittedByName: "Operator", reason: "Incorrect report" };
    expect((await call("POST", `workshop-portal/${p.grantId}/report-lines/${rid}/revisions`, withdrawal, { cookie: p.cookie })).status).toBe(409);
    expect((await call("POST", `challans/${a.id}/receipts/${root}/allocations`, { expectedRevision: c.revision, action: "UNLINK", reason: "Prepare report withdrawal" }, { owner: o })).status).toBe(200);
    c = await detail(o, a.id);
    expect((await call("POST", `workshop-portal/${p.grantId}/report-lines/${rid}/revisions`, { ...withdrawal, expectedRevision: c.revision }, { cookie: p.cookie })).status).toBe(200);
    c = await detail(o, a.id); expect(c.lines[0].position).toMatchObject({ outstanding: "420", unmatched: "80", claimed: "0" });
    expect(c.movementHistory.filter((e: { rootEventId: string }) => e.rootEventId === root).length).toBe(2); expect(c.reportHistory.map((r: { claimedQty: string }) => r.claimedQty)).toEqual(["100", "0"]);
  });
  it("API-T14 retains report-level discrepancies even when total reported and physical quantities agree", async () => {
    const o = await owner("api-offsetting"), a = await f.active(o), p = await exchange(a.token); let c = await detail(o, a.id);
    for (const [reported, accepted] of [["200", "180"], ["100", "120"]]) {
      const report = await call("POST", `workshop-portal/${p.grantId}/return-reports`, { expectedRevision: c.revision, submittedByName: "Operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: a.lineId, reportedQuantity: reported }] }, { cookie: p.cookie });
      const rid = report.payload.data.reportLineIds[0]; c = await detail(o, a.id);
      expect((await call("POST", `challans/${a.id}/receipts`, { expectedRevision: c.revision, receiptDate: "2026-11-03", lines: [{ lineId: a.lineId, reportLineId: rid, acceptedQuantity: accepted, rejectedQuantity: "0" }] }, { owner: o })).status).toBe(201);
      c = await detail(o, a.id);
      const current = c.lines[0].reports.find((r: { id: string }) => r.id === rid);
      expect((await call("POST", `challans/${a.id}/report-lines/${rid}/inspections`, { expectedRevision: c.revision, reportRevisionId: current.revisionId, inspectionState: "COMPLETE", explicitlyDisputed: false, inspectionDate: "2026-11-03" }, { owner: o })).status).toBe(200);
      c = await detail(o, a.id);
    }
    expect(c.lines[0].position).toMatchObject({ claimed: "300", accepted: "300", outstanding: "200" });
    const conflicts = await call("GET", `discrepancies?challanId=${a.id}&type=RETURN_MISMATCH`, undefined, { owner: o });
    expect(conflicts.payload.data.length).toBe(2); expect(conflicts.payload.data.every((d: { quantity: string }) => d.quantity === "20")).toBe(true);
  });
  it("API-T13/15 keeps unknown acknowledgement/value distinct from zero and leaves unverified statutory cases unassessed", async () => {
    const o = await owner("api-unknowns"), a = await f.active(o); let c = await detail(o, a.id);
    expect((await call("POST", `challans/${a.id}/lines/${a.lineId}/metadata-corrections`, { expectedRevision: c.revision, unitMaterialValue: null, category: "UNCLASSIFIED", reason: "Unknown classification and valuation" }, { owner: o })).status).toBe(200);
    c = await detail(o, a.id); expect(c.lines[0].position).toMatchObject({ acknowledged: null, workshopRemaining: null, outstandingValue: null });
    const deadlines = await call("GET", "deadlines?type=STATUTORY&status=REQUIRES_REVIEW", undefined, { owner: o });
    expect(deadlines.status).toBe(200); expect(deadlines.payload.data).toMatchObject([{ applicability: "REQUIRES_REVIEW", dueDate: null }]);
  });
});
