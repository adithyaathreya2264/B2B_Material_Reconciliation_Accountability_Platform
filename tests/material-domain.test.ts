import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { reconcileLine, type LineEvidence } from "../src/modules/reconciliation/domain/reconcile";
import { signPortalSession, verifyPortalSession } from "../src/infrastructure/workshop-session";
import type { Grant } from "../src/modules/platform/model";
import { paginated } from "../src/infrastructure/http/api";
import { listFilters } from "../src/infrastructure/http/list-filters";
import { knownValuation } from "../src/modules/materials/domain/decimal";
const base: LineEvidence = { lineId: "line", unit: "PCS", dispatched: "500", acknowledged: null, unitMaterialValue: null, receipts: [], reports: [] };
describe("DM-T02–05 independent acknowledgement", () => {
  it.each([[null, null, 0], ["0", "0", 1], ["480", "480", 1], ["510", "510", 1]] as const)("preserves %s as an independent claim", (acknowledged, remaining, conflicts) => {
    const p = reconcileLine({ ...base, acknowledged });
    expect(p.outstanding).toBe("500"); expect(p.workshopRemaining).toBe(remaining); expect(p.conflicts.length).toBe(conflicts);
  });
});
describe("DM-T42 deterministic reconciliation and material conservation", () => {
  it("sums exact products before rounding and keeps unknown value coverage separate", () => {
    const rows = Array.from({ length: 3 }, () => ({ outstanding: "0.001", unit: "KG" as const, unitMaterialValue: "4" }));
    expect(knownValuation([...rows, { outstanding: "10", unit: "KG", unitMaterialValue: null }])).toEqual({ knownOutstandingValue: "0.01", unvaluedLineCount: 1, currency: "INR" });
  });
  it("returns identical effective positions and conflict ordering regardless of report/receipt input order", () => {
    const evidence = { ...base, reports: [{ id: "b", quantity: "100", inspectionComplete: true }, { id: "a", quantity: "200", inspectionComplete: true }], receipts: [{ id: "r-b", accepted: "120", rejected: "0", reportId: "b" }, { id: "r-a", accepted: "180", rejected: "0", reportId: "a" }] };
    expect(reconcileLine(evidence)).toEqual(reconcileLine({ ...evidence, reports: evidence.reports.slice().reverse(), receipts: evidence.receipts.slice().reverse() }));
  });
  it("conserves material across deterministic generated receipt sequences and independent contradictory claims", () => {
    for (let seed = 1; seed <= 8; seed++) {
      let state = seed, remaining = 500n;
      const receipts: LineEvidence["receipts"][number][] = [];
      const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state; };
      for (let step = 0; step < 40; step++) {
        const amount = BigInt(next() % 13);
        if (amount > 0n && amount <= remaining) {
          const rejected = BigInt(next() % Number(amount + 1n));
          receipts.push({ id: `${seed}-${step}`, accepted: String(amount - rejected), rejected: String(rejected) });
          remaining -= amount;
        }
        const p = reconcileLine({ ...base, receipts, acknowledged: String(next() % 600), reports: [{ id: "claim", quantity: String(next() % 1000 + 1) }] });
        expect(BigInt(p.accepted) + BigInt(p.rejected) + BigInt(p.outstanding)).toBe(500n);
        expect(p.outstanding).toBe(String(remaining));
      }
    }
  });
});
describe("workshop capability session boundary", () => {
  const secret = "s".repeat(64), at = Date.UTC(2026, 10, 1);
  const grant: Grant = { _id: randomUUID(), orgId: randomUUID(), challanId: randomUUID(), workshopId: randomUUID(), tokenDigestSha256: "a".repeat(64), allowedOps: ["READ"], createdAt: new Date(at), createdByUserId: randomUUID(), expiresAt: new Date(at + 60000), revokedAt: null, lock: 0 };
  it("bounds the signed session by grant expiry and verifies exact grant scope", () => {
    const session = signPortalSession(grant, secret, at);
    expect(session.maxAge).toBe(60);
    expect(verifyPortalSession(session.value, grant._id, secret, at)).toMatchObject({ kind: "WORKSHOP", orgId: grant.orgId, challanId: grant.challanId });
    expect(() => verifyPortalSession(session.value, randomUUID(), secret, at)).toThrow();
    expect(() => verifyPortalSession(session.value, grant._id, secret, at + 60000)).toThrow();
  });
  it("rejects modified payloads, signatures, extra segments, wrong signing keys and revoked grants", () => {
    const session = signPortalSession(grant, secret, at);
    for (const value of [session.value + ".extra", "x" + session.value, session.value.slice(0, -2), ""]) expect(() => verifyPortalSession(value, grant._id, secret, at)).toThrow();
    expect(() => verifyPortalSession(session.value, grant._id, "other".repeat(20), at)).toThrow();
    expect(() => signPortalSession({ ...grant, revokedAt: new Date(at) }, secret, at)).toThrow();
  });
});
describe("signed pagination and strict filter contracts", () => {
  it("binds a cursor to its tenant, route and query, and rejects appended segments", async () => {
    const previous = process.env.WORKSHOP_SESSION_SECRET; process.env.WORKSHOP_SESSION_SECRET = "p".repeat(64);
    try {
      const rows = [{ id: "a" }, { id: "b" }];
      const result = await paginated(rows, new Request("http://localhost:3000/api/v1/challans?limit=1"), "tenant-a", r => r.id).json();
      const cursor = result.meta.nextCursor;
      const request = new Request(`http://localhost:3000/api/v1/challans?limit=1&cursor=${cursor}`);
      expect((await paginated(rows, request, "tenant-a", r => r.id).json()).data).toEqual([{ id: "b" }]);
      expect(() => paginated(rows, request, "tenant-b", r => r.id)).toThrow();
      expect(() => paginated(rows, new Request(`http://localhost:3000/api/v1/challans?limit=1&cursor=${cursor}.extra`), "tenant-a", r => r.id)).toThrow();
    } finally { if (previous === undefined) delete process.env.WORKSHOP_SESSION_SECRET; else process.env.WORKSHOP_SESSION_SECRET = previous; }
  });
  it("rejects duplicate/unknown filters, unsupported statuses and numeric query tricks", () => {
    for (const query of ["status=ADMIN", "status=ACTIVE&status=INACTIVE", "orgId=other"]) expect(() => listFilters(new Request(`http://localhost/api/v1/workshops?${query}`), "workshops")).toThrow();
    for (const limit of ["1e2", "0x10", "101", "0"]) expect(() => paginated([], new Request(`http://localhost/api/v1/challans?limit=${limit}`), "a", () => "")).toThrow();
  });
});
