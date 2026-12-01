import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { WorkflowFixture } from "./helpers/workflow-fixture";

describe.skipIf(!process.env.TEST_RUNTIME_MONGODB_URI)("local Next.js workshop HTTP transport", () => {
  const f = new WorkflowFixture(), origin = "http://localhost:3000";
  beforeAll(async () => { await f.open(); });
  afterAll(async () => { await f.close(); });
  async function request(path: string, method = "GET", data?: unknown, cookie?: string, key = randomUUID()) {
    return fetch(`${origin}${path}`, { method, redirect: "manual", headers: { Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key, ...(cookie ? { Cookie: cookie } : {}) }, ...(method === "GET" ? {} : { body: JSON.stringify(data) }), signal: AbortSignal.timeout(20000) });
  }
  it("exchanges a real grant for an HttpOnly cookie, persists independent reports and denies replay after revoke", async () => {
    const owner = await f.owner("http-portal"), a = await f.active(owner);
    const exchanged = await request("/api/v1/workshop-portal/exchange", "POST", { token: a.token });
    expect(exchanged.status).toBe(200);
    const cookieHeader = exchanged.headers.get("set-cookie")!;
    expect(cookieHeader.toLowerCase().includes("httponly")).toBe(true); expect(cookieHeader.toLowerCase().includes("samesite=strict")).toBe(true);
    const cookie = cookieHeader.split(";")[0];
    const receipt = await exchanged.json(); expect(JSON.stringify(receipt).includes(a.token)).toBe(false);
    const shared = await request(`/api/v1/workshop-portal/${a.actor.grantId}/challan`, "GET", undefined, cookie);
    expect(shared.status).toBe(200); expect(shared.headers.get("cache-control")).toBe("no-store");
    let c = (await shared.json()).data;
    for (const field of ["unitMaterialValue", "estimatedValue", "outstandingValue", "Private challan note", "Private line note"]) expect(JSON.stringify(c)).not.toContain(field);
    const key = randomUUID(), acknowledgement = { expectedRevision: c.revision, submittedByName: "Synthetic HTTP operator", receiptDate: "2026-11-01", lines: [{ lineId: a.lineId, receivedQuantity: "500" }] };
    const ack = await request(`/api/v1/workshop-portal/${a.actor.grantId}/acknowledgements`, "POST", acknowledgement, cookie, key);
    expect(ack.status).toBe(201); expect((await ack.json()).data.submissionId).toBeTruthy();
    const replay = await request(`/api/v1/workshop-portal/${a.actor.grantId}/acknowledgements`, "POST", acknowledgement, cookie, key);
    expect(replay.status).toBe(201); expect((await replay.json()).data.replayed).toBe(true);
    c = await f.detail(owner, a.id);
    expect(c.lines[0].position).toMatchObject({ acknowledged: "500", outstanding: "500" });
    const reported = await request(`/api/v1/workshop-portal/${a.actor.grantId}/return-reports`, "POST", { expectedRevision: c.revision, submittedByName: "Synthetic HTTP operator", returnDispatchDate: "2026-11-02", lines: [{ lineId: a.lineId, reportedQuantity: "50" }] }, cookie);
    expect(reported.status).toBe(201); const reportId = (await reported.json()).data.reportLineIds[0];
    c = await f.detail(owner, a.id); expect(c.lines[0].position).toMatchObject({ outstanding: "500", claimed: "50" });
    await f.service.receipt(owner, randomUUID(), a.id, { expectedRevision: c.revision, receiptDate: "2026-11-03", lines: [{ lineId: a.lineId, reportLineId: reportId, acceptedQuantity: "50", rejectedQuantity: "0" }] });
    const matched = await request(`/api/v1/workshop-portal/${a.actor.grantId}/challan`, "GET", undefined, cookie);
    expect((await matched.json()).data.lines[0].returnStates).toMatchObject([{ status: "MATCHED", allocated: "50" }]);
    c = await f.detail(owner, a.id);
    await f.service.revokeGrant(owner, randomUUID(), a.id, a.actor.grantId, { expectedRevision: c.revision });
    const revoked = await request(`/api/v1/workshop-portal/${a.actor.grantId}/acknowledgements`, "POST", acknowledgement, cookie, key);
    expect(revoked.status).toBe(401);
    expect((await request("/api/v1/workshop-portal/exchange", "POST", { token: a.token })).status).toBe(401);
  });
  it("keeps manufacturer endpoints protected by the production Clerk adapter", async () => {
    expect((await request("/api/v1/me")).status).toBe(401);
    const response = await fetch(`${origin}/api/v1/challans`, { headers: { Authorization: "Bearer invalid-session-token", "x-clerk-auth-status": "signed-in", "x-clerk-auth-user-id": "forged-user" }, signal: AbortSignal.timeout(20000) });
    expect(response.status).toBe(401);
  });
});
