import type { ClientSession, Db, Filter, UpdateFilter } from "mongodb";
import { MongoClientBulkWriteError, MongoError } from "mongodb";
import type { Base, Collections } from "@/modules/platform/model";
import { tenantContext, type TenantContext } from "./tenant";
import { assertTenantCollection, entityId, requireTransaction, safeFilter, safeUpdate, HISTORY_COLLECTIONS } from "./guards";
import { inspectSchema } from "./schema";
import { z } from "zod";
import { reportingRepository } from "./reporting";
type TenantCollection = Exclude<keyof Collections, "users">;
type EvidenceRows = { lines: Collections["challan_lines"][]; movements: Collections["material_movement_events"][]; acknowledgements: Collections["workshop_acknowledgements"][]; reports: Collections["workshop_return_reports"][]; inspections: Collections["receipt_inspections"][]; allocations: Collections["receipt_allocations"][] };
type Mutable = "organizations" | "memberships" | "workshops" | "challans" | "challan_lines" | "challan_line_positions" | "discrepancies" | "workshop_access_grants" | "mcp_grants";
export function repository(db: Db, context: TenantContext, session: ClientSession, batching = false) {
  const { orgId } = tenantContext(context.orgId);
  const options = { session, ignoreUndefined: true };
  const evidenceCache = new Map<string, EvidenceRows>();
  const pending: { name: TenantCollection; document: Collections[TenantCollection] }[] = [];
  const positionWrites = new Map<string, Omit<Collections["challan_line_positions"], "_id" | "orgId">>();
  const matches = (document: object, filter: object) => Object.entries(filter).every(([key, value]) => { const actual = (document as Record<string, unknown>)[key]; return actual instanceof Date && value instanceof Date ? actual.getTime() === value.getTime() : actual === value; });
  async function flush() {
    requireTransaction(session);
    if (!pending.length && !positionWrites.size) return;
    try { await db.client.bulkWrite<Record<string, Base>>([
        ...pending.map(item => ({ namespace: `${db.databaseName}.${item.name}`, name: "insertOne" as const, document: item.document })),
        ...[...positionWrites].map(([_id, fields]) => ({ namespace: `${db.databaseName}.challan_line_positions`, name: "updateOne" as const, filter: { _id, orgId }, update: { $set: fields }, upsert: true })),
    ], { session, ordered: true, ignoreUndefined: true }); }
    catch (error) {
      // Preserve server retry labels for withTransaction; never turn a transient
      // server failure into an unlabelled wrapper or an early committed result.
      if (error instanceof MongoClientBulkWriteError && error.cause instanceof MongoError) throw error.cause;
      throw error;
    }
    pending.length = 0;
    positionWrites.clear();
  }
  return Object.freeze({
    reporting: new Proxy(reportingRepository(db, orgId, session), { get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => { if (pending.length || positionWrites.size) await flush(); return Reflect.apply(value, target, args); };
    } }),
    flush,
    async evidence(challanId: string) {
      entityId.parse(challanId);
      const cached = evidenceCache.get(challanId); if (cached) return cached;
      const collections = { lines: "challan_lines", movements: "material_movement_events", acknowledgements: "workshop_acknowledgements", reports: "workshop_return_reports", inspections: "receipt_inspections", allocations: "receipt_allocations" } as const;
      const value = await db.collection("challans").aggregate<EvidenceRows>([
        { $match: { orgId, _id: challanId } },
        ...Object.entries(collections).map(([as, from]) => ({ $lookup: { from, pipeline: [{ $match: { orgId, challanId } }, { $sort: { aggregateRevision: 1, recordedAt: 1, _id: 1 } }, { $limit: 10001 }], as } })),
        { $project: { _id: 0, ...Object.fromEntries(Object.keys(collections).map(key => [key, 1])) } },
      ], { ...options, maxTimeMS: 10000 }).next();
      if (!value) throw new Error("Challan evidence unavailable.");
      for (const [key, collection] of Object.entries(collections)) {
        const staged = pending.filter(item => item.name === collection && "challanId" in item.document && item.document.challanId === challanId);
        // The fixed collection-to-array map supplies the corresponding row type.
        (value[key as keyof EvidenceRows] as Base[]).push(...staged.map(item => item.document));
      }
      if (Object.values(value).some(rows => rows.length > 10000)) throw new Error("History requires paginated processing.");
      evidenceCache.set(challanId, value);
      return value;
    },
    historyPage(name: "audit_events", challanId: string, after: string, limit: number) {
      entityId.parse(challanId);
      if (!Number.isInteger(limit) || limit < 1 || limit > 101) throw new Error("Invalid history page size.");
      const separator = after.lastIndexOf(":");
      const time = after ? new Date(after.slice(0, separator)) : null, id = after.slice(separator + 1);
      if (after && (!time || !Number.isFinite(time.getTime()) || time.toISOString() !== after.slice(0, separator))) throw new Error("Invalid history cursor.");
      if (after) entityId.parse(id);
      return db.collection<Collections["audit_events"]>(name).find({ orgId, challanId, ...(time ? { $or: [{ recordedAt: { $gt: time } }, { recordedAt: time, _id: { $gt: id } }] } : {}) }, options).sort({ recordedAt: 1, _id: 1 }).limit(limit).toArray();
    },
    async byIds<K extends TenantCollection>(name: K, ids: string[]) {
      assertTenantCollection(name);
      if (ids.length > 101) throw new Error("Too many record identifiers.");
      ids.forEach(id => entityId.parse(id));
      return db.collection<Collections[K]>(name).find({ orgId, _id: { $in: ids } } as unknown as Filter<Collections[K]>, options).toArray();
    },
    async page<K extends TenantCollection>(name: K, filter: Partial<Collections[K]> = {}, after = "", limit = 100) {
      assertTenantCollection(name); safeFilter(filter, orgId);
      if (after) entityId.parse(after);
      if (!Number.isInteger(limit) || limit < 1 || limit > 101) throw new Error("Invalid database page size.");
      return db.collection<Collections[K]>(name).find({ ...filter, orgId, ...(after ? { _id: { $gt: after } } : {}) } as Filter<Collections[K]>, options).sort({ _id: 1 }).limit(limit).toArray();
    },
    async forChallans<K extends TenantCollection>(name: K, challanIds: string[]) {
      assertTenantCollection(name);
      if (challanIds.length > 101) throw new Error("Too many parent records.");
      challanIds.forEach(id => entityId.parse(id));
      return db.collection<Collections[K]>(name).find({ orgId, challanId: { $in: challanIds } } as unknown as Filter<Collections[K]>, options).limit(10001).toArray().then(records => {
        if (records.length > 10000) throw new Error("Related history requires a narrower page.");
        return records;
      });
    },
    async find<K extends TenantCollection>(name: K, filter: Partial<Collections[K]> = {}) {
      assertTenantCollection(name); safeFilter(filter, orgId);
      const records = await db.collection<Collections[K]>(name).find({ ...filter, orgId } as Filter<Collections[K]>, options).sort({ aggregateRevision: 1, recordedAt: 1, _id: 1 }).limit(10001).toArray() as unknown as Collections[K][];
      records.push(...pending.filter(item => item.name === name && matches(item.document, filter)).map(item => item.document as Collections[K]));
      if (name === "challan_line_positions") {
        for (const [_id, fields] of positionWrites) {
          const index = records.findIndex(record => record._id === _id);
          if (index >= 0) records.splice(index, 1);
          const updated = { ...fields, _id, orgId };
          if (matches(updated, filter)) records.push(updated as Collections[K]);
        }
      }
      if (records.length > 10000) throw new Error("History requires paginated processing.");
      return records;
    },
    one<K extends TenantCollection>(name: K, filter: Partial<Collections[K]>): Promise<Collections[K] | null> {
      assertTenantCollection(name); safeFilter(filter, orgId);
      const queued = pending.find(item => item.name === name && matches(item.document, filter));
      if (queued) return Promise.resolve(queued.document as Collections[K]);
      if (name === "challan_line_positions") {
        const updated = [...positionWrites].map(([_id, fields]) => ({ ...fields, _id, orgId })).find(record => matches(record, filter));
        if (updated) return Promise.resolve(updated as Collections[K]);
      }
      return db.collection<Collections[K]>(name).findOne({ ...filter, orgId } as Filter<Collections[K]>, options).then(value => {
      if (value && name === "challan_line_positions" && positionWrites.has(value._id)) {
        const current = { ...positionWrites.get(value._id)!, _id: value._id, orgId };
        return matches(current, filter) ? current as unknown as Collections[K] : null;
      }
      return value as unknown as Collections[K] | null;
      });
    },
    async insert<K extends TenantCollection>(name: K, document: Omit<Collections[K], "orgId">) {
      requireTransaction(session); assertTenantCollection(name); entityId.parse(document._id);
      const value = { ...document, orgId } as Collections[K];
      if (batching && [...HISTORY_COLLECTIONS, "idempotency_records", "discrepancies", "challan_lines"].includes(name)) pending.push({ name, document: value });
      else await db.collection<Base>(name).insertOne(value, options);
      const parent = "challanId" in value && typeof value.challanId === "string" ? evidenceCache.get(value.challanId) : null;
      if (parent) {
        if (name === "challan_lines") parent.lines.push(value as Collections["challan_lines"]);
        if (name === "material_movement_events") parent.movements.push(value as Collections["material_movement_events"]);
        if (name === "workshop_acknowledgements") parent.acknowledgements.push(value as Collections["workshop_acknowledgements"]);
        if (name === "workshop_return_reports") parent.reports.push(value as Collections["workshop_return_reports"]);
        if (name === "receipt_inspections") parent.inspections.push(value as Collections["receipt_inspections"]);
        if (name === "receipt_allocations") parent.allocations.push(value as Collections["receipt_allocations"]);
      }
    },
    async set<K extends Mutable>(name: K, _id: string, fields: Partial<Omit<Collections[K], "_id" | "orgId">>, upsert = false) {
      requireTransaction(session); safeUpdate(name, fields); entityId.parse(_id);
      const inserted = pending.find(item => item.name === name && item.document._id === _id);
      if (inserted) {
        inserted.document = { ...inserted.document, ...fields } as Collections[TenantCollection];
        if (name === "challan_lines") evidenceCache.clear();
        return;
      }
      if (batching && name === "challan_line_positions") {
        const values = fields as Partial<Collections["challan_line_positions"]>, prior = positionWrites.get(_id);
        if (prior || upsert && values.current && values.challanId && values.dispatchedTotal && values.unit) {
          positionWrites.set(_id, { ...prior, ...values } as Omit<Collections["challan_line_positions"], "_id" | "orgId">);
          return;
        }
      }
      await db.collection<Collections[K]>(name).updateOne({ _id, orgId } as Filter<Collections[K]>, { $set: fields } as UpdateFilter<Collections[K]>, { ...options, upsert });
      if (name === "challan_lines") evidenceCache.clear();
    },
    async lockChallan(_id: string, revision: number) {
      requireTransaction(session); entityId.parse(_id);
      if (!Number.isSafeInteger(revision) || revision < 1 || revision >= 2147483647) throw new Error("Invalid challan revision.");
      return db.collection<Collections["challans"]>("challans").findOneAndUpdate(
        { _id, orgId, revision }, { $inc: { revision: 1 }, $set: { updatedAt: new Date() } }, { session, returnDocument: "after" });
    },
    async lockMembership(_id: string, userId: string) {
      requireTransaction(session); entityId.parse(_id); entityId.parse(userId);
      return db.collection<Collections["memberships"]>("memberships").findOneAndUpdate({ _id, orgId, userId, status: "ACTIVE" }, { $inc: { lock: 1 } }, { session, returnDocument: "after" });
    },
    async lockMcpGrant(_id: string) {
      requireTransaction(session); entityId.parse(_id);
      return db.collection<Collections["mcp_grants"]>("mcp_grants").findOneAndUpdate({ _id, orgId, status: "ACTIVE", expiresAt: { $gt: new Date() } }, { $inc: { lock: 1 } }, { session, returnDocument: "after" });
    },
    async lockGrant(_id: string, challanId: string) {
      requireTransaction(session); entityId.parse(_id); entityId.parse(challanId);
      return db.collection<Collections["workshop_access_grants"]>("workshop_access_grants").findOneAndUpdate({ _id, orgId, challanId, revokedAt: null, expiresAt: { $gt: new Date() } }, { $inc: { lock: 1 } }, { session, returnDocument: "after" });
    },
    async lockWorkshop(_id: string) {
      requireTransaction(session); entityId.parse(_id);
      return db.collection<Collections["workshops"]>("workshops").findOneAndUpdate({ _id, orgId, status: "ACTIVE" }, { $inc: { revision: 1 } }, { session, returnDocument: "after" });
    },
    async removeDraftLines(challanId: string) {
      requireTransaction(session); entityId.parse(challanId);
      await db.collection<Collections["challan_lines"]>("challan_lines").deleteMany({ orgId, challanId, isFrozen: false }, options);
      evidenceCache.delete(challanId);
    },
  });
}
export type Repository = ReturnType<typeof repository>;

// Narrow, pre-tenant identity and capability lookups. No business data is returned.
export async function identityLookup(db: Db, identityIssuer: string, identitySubject: string, session: ClientSession) {
  return (await identityState(db, identityIssuer, identitySubject, session)).membership;
}
export async function identityState(db: Db, identityIssuer: string, identitySubject: string, session: ClientSession) {
  z.url().max(2048).parse(identityIssuer); z.string().min(1).max(200).parse(identitySubject);
  const user = await db.collection<Collections["users"]>("users").findOne({ identityIssuer, identitySubject }, { session, projection: { _id: 1, onboardingOperationId: 1, onboardingPayloadHash: 1 } });
  const membership = user ? await db.collection<Collections["memberships"]>("memberships").findOne({ userId: user._id, status: "ACTIVE" }, { session, projection: { _id: 1, orgId: 1, userId: 1, status: 1, role: 1 } }) : null;
  return { user: user ? { _id: user._id, onboardingOperationId: user.onboardingOperationId, onboardingPayloadHash: user.onboardingPayloadHash } : null,
    membership: membership ? { _id: membership._id, orgId: membership.orgId, userId: membership.userId, status: membership.status, role: membership.role } : null };
}
export async function identityInsert(db: Db, user: Collections["users"], session: ClientSession) {
  requireTransaction(session); entityId.parse(user._id);
  await db.collection<Collections["users"]>("users").insertOne(user, { session });
}
export async function grantLookup(db: Db, tokenDigestSha256: string) {
  z.string().regex(/^[a-f0-9]{64}$/).parse(tokenDigestSha256);
  return db.collection<Collections["workshop_access_grants"]>("workshop_access_grants").findOne({ tokenDigestSha256, revokedAt: null, expiresAt: { $gt: new Date() } });
}
export async function schemaInstalled(db: Db) {
  return (await inspectSchema(db)).length === 0;
}
export async function consumeLimit(db: Db, key: string, maximum: number, seconds: number) {
  const start = Math.floor(Date.now() / (seconds * 1000));
  const doc = await db.collection<{ _id: string; count: number; expiresAt: Date }>("rate_limits").findOneAndUpdate(
    { _id: `${key}:${start}` }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((start + 2) * seconds * 1000) } }, { upsert: true, returnDocument: "after" });
  return doc!.count <= maximum;
}
