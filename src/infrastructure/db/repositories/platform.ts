import type { ClientSession, Db, Filter, UpdateFilter } from "mongodb";
import type { Base, Collections } from "@/modules/platform/model";
import { tenantContext, type TenantContext } from "./tenant";
import { assertTenantCollection, entityId, requireTransaction, safeFilter, safeUpdate } from "./guards";
import { inspectSchema } from "./schema";
import { z } from "zod";
type TenantCollection = Exclude<keyof Collections, "users">;
type Mutable = "organizations" | "memberships" | "workshops" | "challans" | "challan_lines" | "challan_line_positions" | "discrepancies" | "workshop_access_grants";
export function repository(db: Db, context: TenantContext, session: ClientSession) {
  const { orgId } = tenantContext(context.orgId);
  const options = { session, ignoreUndefined: true };
  return Object.freeze({
    async find<K extends TenantCollection>(name: K, filter: Partial<Collections[K]> = {}) {
      assertTenantCollection(name); safeFilter(filter, orgId);
      const records = await db.collection<Collections[K]>(name).find({ ...filter, orgId } as Filter<Collections[K]>, options).sort({ aggregateRevision: 1, recordedAt: 1, _id: 1 }).limit(10001).toArray();
      if (records.length > 10000) throw new Error("History requires paginated processing.");
      return records;
    },
    one<K extends TenantCollection>(name: K, filter: Partial<Collections[K]>) {
      assertTenantCollection(name); safeFilter(filter, orgId);
      return db.collection<Collections[K]>(name).findOne({ ...filter, orgId } as Filter<Collections[K]>, options);
    },
    async insert<K extends TenantCollection>(name: K, document: Omit<Collections[K], "orgId">) {
      requireTransaction(session); assertTenantCollection(name); entityId.parse(document._id);
      await db.collection<Base>(name).insertOne({ ...document, orgId } as Collections[K], options);
    },
    async set<K extends Mutable>(name: K, _id: string, fields: Partial<Omit<Collections[K], "_id" | "orgId">>, upsert = false) {
      requireTransaction(session); safeUpdate(name, fields); entityId.parse(_id);
      await db.collection<Collections[K]>(name).updateOne({ _id, orgId } as Filter<Collections[K]>, { $set: fields } as UpdateFilter<Collections[K]>, { ...options, upsert });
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
