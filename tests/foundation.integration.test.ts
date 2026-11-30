import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Decimal128, MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { MaterialPlatform } from "../src/modules/platform/operations";
import { inspectSchema } from "../src/infrastructure/db/repositories/schema";
import { identityLookup, repository } from "../src/infrastructure/db/repositories/platform";
import { appendOnlyRepository } from "../src/infrastructure/db/repositories/tenant";
import { RuntimePool, verifyRuntimeRole, POOL_OPTIONS } from "../src/infrastructure/db/pool";
import { challanDetail } from "../src/modules/platform/queries";
import { cleanupFixtureTenants } from "./helpers/fixture-cleanup";
import type { Actor } from "../src/modules/platform/model";

const runtimeUri = process.env.TEST_RUNTIME_MONGODB_URI;
describe.skipIf(!runtimeUri)("IMP-05–08 foundation against app_runtime", () => {
  const runId = randomUUID(), orgIds = new Set<string>(), userIds = new Set<string>();
  const pool = new RuntimePool();
  let client: MongoClient, service: MaterialPlatform;
  let owner: Extract<Actor, { kind: "MANUFACTURER" }>, other: Extract<Actor, { kind: "MANUFACTURER" }>;
  beforeAll(async () => {
    const name = process.env.TEST_DB_NAME!;
    client = await pool.get(runtimeUri!, c => verifyRuntimeRole(c, name));
    service = new MaterialPlatform(client.db(name), client);
    expect(await inspectSchema(service.db)).toEqual([]);
    async function org(suffix: string) {
      const subject = `foundation:${runId}:${suffix}`;
      const result = await service.onboard("https://foundation.example.test", subject, { name: `Foundation fixture ${suffix}`, ownerName: "Synthetic test owner" });
      orgIds.add(result.orgId);
      const session = client.startSession();
      try {
        const m = (await identityLookup(service.db, "https://foundation.example.test", subject, session))!;
        userIds.add(m.userId);
        return { kind: "MANUFACTURER" as const, orgId: m.orgId, userId: m.userId, membershipId: m._id };
      } finally { await session.endSession(); }
    }
    owner = await org("A"); other = await org("B");
  });
  afterAll(async () => {
    // Administrative access is used only for cleanup of these exact synthetic tenant IDs.
    // All service calls, schema checks and test mutations above/below use app_runtime.
    try { await cleanupFixtureTenants(process.env.TEST_CLEANUP_MONGODB_URI!, process.env.TEST_DB_NAME!, orgIds, userIds, "https://foundation.example.test", `foundation:${runId}:`); }
    finally { await pool.close(); }
  });
  const read = (id: string) => service.read(owner, r => challanDetail(r, id));
  async function workshop(actor = owner) {
    return (await service.saveWorkshop(actor, randomUUID(), { name: "Fixture processing partner", processingType: "Plating" })).workshopId as string;
  }
  async function draft(reference = `FIXTURE-${randomUUID()}`, date = "2026-11-01") {
    return (await service.saveDraft(owner, randomUUID(), { reference, workshopId: await workshop(), challanDate: date, dispatchDate: date, dispatchSource: "PRINCIPAL_PREMISES", lines: [{ materialName: "Fixture brackets", quantity: "100", unit: "PCS", category: "INPUT", unitMaterialValue: "150" }] })).challanId as string;
  }
  it("DB-T01 verifies every installed validator/index and repeated setup evidence", async () => {
    expect(await inspectSchema(service.db)).toEqual([]);
  });
  it("DB-T02 rejects missing tenant context before issuing a query", async () => {
    const session = client.startSession();
    try {
      expect(() => repository(service.db, { orgId: "" }, session)).toThrow();
      await expect(identityLookup(service.db, { $ne: null } as never, "fixture", session)).rejects.toThrow();
    }
    finally { await session.endSession(); }
  });
  it("DB-T03 isolates reads and writes, including attempted tenant and identity overrides", async () => {
    const wid = await workshop(other);
    expect(await service.read(owner, r => r.one("workshops", { _id: wid }))).toBeNull();
    await service.execute(owner, "foundation-tenant-writes", randomUUID(), {}, async r => {
      await r.set("workshops", wid, { name: "Attempted cross-tenant edit" });
      await expect(r.set("workshops", wid, { orgId: owner.orgId } as never)).rejects.toThrow("Immutable identity");
      await expect(r.set("audit_events" as never, randomUUID(), {})).rejects.toThrow("Append-only");
      expect(() => r.one("workshops", { _id: { $ne: null } } as never)).toThrow("scalar equality");
      expect(() => r.one("workshops", { orgId: other.orgId })).toThrow("cannot be overridden");
      return { checked: true };
    });
    expect((await service.read(other, r => r.one("workshops", { _id: wid })))!.name).toBe("Fixture processing partner");
  });
  it("DB-T04 aborts cross-tenant resource references", async () => {
    const wid = await workshop(other);
    await expect(service.saveDraft(owner, randomUUID(), { workshopId: wid, lines: [] })).rejects.toThrow("unavailable");
  });
  it("DB-T05 exposes read/append only for history and requires transactions for mutations", async () => {
    const session = client.startSession();
    try {
      const history = appendOnlyRepository(service.db, "audit_events", owner);
      expect("set" in history || "update" in history || "delete" in history).toBe(false);
      const r = repository(service.db, owner, session);
      await expect(r.set("workshops", randomUUID(), { name: "No transaction" })).rejects.toThrow("active transaction");
      await expect(r.lockChallan(randomUUID(), 1)).rejects.toThrow("active transaction");
    } finally { await session.endSession(); }
  });
  it("DB-T06 rejects schema/admin operations and other-database access under runtime", async () => {
    await verifyRuntimeRole(client, process.env.TEST_DB_NAME!);
    const denied = client.db(`mrap_denied_${runId.replaceAll("-", "").slice(0, 20)}`);
    const deniedCommands = [
      { collMod: "nonexistent_fixture", validator: {} },
      { dropDatabase: 1 },
      { createUser: `fixture_${runId}`, pwd: randomUUID(), roles: [] },
    ];
    async function deniedAccess(operation: Promise<unknown>) {
      try { await operation; throw new Error("An operation requiring forbidden privileges unexpectedly succeeded."); }
      catch (error) {
        expect(error).toBeInstanceOf(Error);
        const denied = error as { code?: number; message: string };
        expect([13, 8000]).toContain(denied.code);
        expect(denied.message).toMatch(/not authorized|not[_ ]allowed|unauthorized|not permitted/i);
      }
    }
    for (const command of deniedCommands) await deniedAccess(denied.command(command));
    await deniedAccess(denied.collection("fixture").findOne({}));
    // No potentially destructive administrative operation is issued against the app database.
    await deniedAccess(service.db.command({ collMod: "nonexistent_foundation_fixture", validator: {} }));
  });
  it("DB-T07 rejects missing tenants, wrong enums, nondecimal values, invalid scale and nonfinite decimals at the database", async () => {
    const timestamp = new Date();
    const minimal = { _id: randomUUID(), orgId: owner.orgId, name: "Fixture", processingType: "Plating", status: "ACTIVE", revision: 1, createdAt: timestamp, updatedAt: timestamp };
    const { orgId: omitted, ...noTenant } = minimal; void omitted;
    for (const bad of [noTenant, { ...minimal, status: "ADMIN" }]) {
      await expect(service.db.collection("workshops").insertOne(bad as never)).rejects.toMatchObject({ code: 121 });
    }
    const line = { _id: randomUUID(), orgId: owner.orgId, challanId: randomUUID(), lineIndex: 0, itemName: "Fixture", unit: "PCS", materialCategory: "INPUT", dispatchedQty: Decimal128.fromString("1"), unitValue: null, isFrozen: false, createdAt: timestamp, updatedAt: timestamp };
    for (const q of [1.25, Decimal128.fromString("NaN"), Decimal128.fromString("Infinity"), Decimal128.fromString("-1"), Decimal128.fromString("1.5"), Decimal128.fromString("1000000000")]) {
      await expect(service.db.collection("challan_lines").insertOne({ ...line, dispatchedQty: q } as never)).rejects.toMatchObject({ code: 121 });
    }
    await expect(service.db.collection("challan_lines").insertOne({ ...line, unit: "KG", dispatchedQty: Decimal128.fromString("0.0001") } as never)).rejects.toMatchObject({ code: 121 });
  });
  it("DB-T08 serializes concurrent 80/60 receipts against 100 outstanding", async () => {
    const cid = await draft(); await service.confirm(owner, randomUUID(), cid, { expectedRevision: "1" });
    const c = await read(cid), lineId = c.lines[0].lineId;
    const results = await Promise.allSettled(["80", "60"].map(acceptedQuantity => service.receipt(owner, randomUUID(), cid, { expectedRevision: c.revision, receiptDate: "2026-11-02", lines: [{ lineId, acceptedQuantity, rejectedQuantity: "0" }] })));
    expect(results.filter(r => r.status === "fulfilled").length).toBe(1);
    expect(["20", "40"]).toContain((await read(cid)).lines[0].position!.outstanding);
  });
  it("DB-T09 deduplicates concurrent identical operations and rejects changed payload", async () => {
    const operation = randomUUID(), input = { name: "Idempotent fixture", processingType: "Plating" };
    const [a, b] = await Promise.all([service.saveWorkshop(owner, operation, input), service.saveWorkshop(owner, operation, input)]);
    expect(a.workshopId).toBe(b.workshopId);
    await expect(service.saveWorkshop(owner, operation, { ...input, name: "Changed" })).rejects.toThrow("different input");
  });
  it("DB-T10 rolls back an injected mid-command failure and leaves no successful idempotency outcome", async () => {
    const targetId = randomUUID(), operation = randomUUID();
    await expect(service.execute(owner, "foundation-fault", operation, {}, async r => {
      await r.insert("workshops", { _id: targetId, name: "Rollback fixture", processingType: "Plating", status: "ACTIVE", revision: 1, createdAt: new Date(), updatedAt: new Date() });
      await service.audit(r, owner, "FOUNDATION_FAULT_FIXTURE", targetId);
      throw new Error("Injected failure");
    })).rejects.toThrow("Injected failure");
    await service.read(owner, async r => {
      expect(await r.one("workshops", { _id: targetId })).toBeNull();
      expect(await r.one("audit_events", { targetId })).toBeNull();
      expect(await r.one("idempotency_records", { idempotencyKey: operation })).toBeNull();
    });
  });
  it("DB-T11 round-trips exact boundary quantities and unit valuation under the runtime role", async () => {
    const result = await service.saveDraft(owner, randomUUID(), { lines: [{ materialName: "KG fixture", quantity: "999999999.999", unit: "KG", unitMaterialValue: "99999999.9999" }] });
    const c = await read(result.challanId as string);
    expect(c.lines[0].quantity).toBe("999999999.999"); expect(c.lines[0].unitMaterialValue).toBe("99999999.9999");
  });
  it("DB-T12 enforces normalized confirmed-reference uniqueness within fiscal year and permits separate years", async () => {
    const reference = `REF-${randomUUID()}`;
    const a = await draft(reference, "2025-04-01"), b = await draft(` ${reference.toLowerCase()} `, "2026-03-31"), c = await draft(reference, "2026-04-01");
    await service.confirm(owner, randomUUID(), a, { expectedRevision: "1" });
    await expect(service.confirm(owner, randomUUID(), b, { expectedRevision: "1" })).rejects.toMatchObject({ code: 11000 });
    expect((await read(b)).lifecycle).toBe("DRAFT");
    await service.confirm(owner, randomUUID(), c, { expectedRevision: "1" });
  });
  it("IMP-06 reuses a bounded pool under concurrent real read load", async () => {
    const active = new Map<string, number>(); let peak = 0;
    const onOut = (event: { address: string }) => { const count = (active.get(event.address) ?? 0) + 1; active.set(event.address, count); peak = Math.max(peak, count); };
    const onIn = (event: { address: string }) => active.set(event.address, (active.get(event.address) ?? 0) - 1);
    client.on("connectionCheckedOut", onOut); client.on("connectionCheckedIn", onIn);
    try {
      const reused = await Promise.all(Array.from({ length: 12 }, () => pool.get(runtimeUri!, async () => { throw new Error("Cached connection should not reverify."); })));
      expect(reused.every(c => c === client)).toBe(true);
      await Promise.all(Array.from({ length: 12 }, () => service.db.command({ ping: 1 })));
      expect(POOL_OPTIONS.maxPoolSize).toBe(5);
      expect(peak).toBeGreaterThanOrEqual(1); expect(peak).toBeLessThanOrEqual(5);
    } finally { client.off("connectionCheckedOut", onOut); client.off("connectionCheckedIn", onIn); }
  });
  it("IMP-07 makes concurrent onboarding idempotent and binds the operation to its input", async () => {
    const subject = `foundation:${runId}:signup-race`, operation = randomUUID();
    const profile = { name: "Foundation fixture signup race", ownerName: "Synthetic test owner" };
    const results = await Promise.allSettled([service.onboard("https://foundation.example.test", subject, profile, operation), service.onboard("https://foundation.example.test", subject, profile, operation)]);
    const session = client.startSession();
    try {
      const m = await identityLookup(service.db, "https://foundation.example.test", subject, session);
      if (m) { orgIds.add(m.orgId); userIds.add(m.userId); }
      expect(m).not.toBeNull();
      expect(results.every(r => r.status === "fulfilled")).toBe(true);
      for (const r of results) if (r.status === "fulfilled") expect(r.value.orgId).toBe(m!.orgId);
    } finally { await session.endSession(); }
    await expect(service.onboard("https://foundation.example.test", subject, { ...profile, name: "Changed profile" }, operation)).rejects.toThrow("different input");
  });
  it("IMP-07 preserves archived workshop history while blocking a new dispatch", async () => {
    const cid = await draft(), c = await read(cid);
    await service.workshopStatus(owner, randomUUID(), c.workshopId!, "INACTIVE");
    await expect(service.confirm(owner, randomUUID(), cid, { expectedRevision: "1" })).rejects.toThrow("active workshop");
    expect((await read(cid)).lifecycle).toBe("DRAFT");
    expect(await service.read(owner, r => r.one("workshops", { _id: c.workshopId! }))).not.toBeNull();
    await service.workshopStatus(owner, randomUUID(), c.workshopId!, "ACTIVE");
    await service.confirm(owner, randomUUID(), cid, { expectedRevision: "1" });
  });
  it("IMP-07 denies forged, inactive and cross-organization actor memberships before replay", async () => {
    await expect(service.read({ ...owner, membershipId: other.membershipId }, async () => null)).rejects.toThrow("access is unavailable");
    const wid = await workshop(other), operation = randomUUID();
    const input = { name: "Before deactivation", processingType: "Plating" };
    await service.saveWorkshop(other, operation, input, wid);
    await service.execute(other, "fixture-deactivate", randomUUID(), {}, async r => { await r.set("memberships", other.membershipId, { status: "INACTIVE" }); return {}; });
    await expect(service.saveWorkshop(other, operation, input, wid)).rejects.toThrow("access is unavailable");
    await expect(service.read(other, async () => null)).rejects.toThrow("access is unavailable");
  });
});
