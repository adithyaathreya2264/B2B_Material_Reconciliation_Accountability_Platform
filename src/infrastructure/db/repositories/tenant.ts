import type { ClientSession, Db } from "mongodb";
import { z } from "zod";
import { HISTORY_COLLECTIONS, assertTenantCollection } from "./guards";

const uuid = z.uuid();
export interface TenantContext { readonly orgId: string }
export function tenantContext(orgId: string): TenantContext {
  return Object.freeze({ orgId: uuid.parse(orgId) });
}

export interface TenantDocument { _id: string; orgId: string }
export type BusinessCollection = "workshops" | "challans" | "challan_lines" | "challan_line_positions" |
  "discrepancies" | "mcp_grants" | "workshop_access_grants" | "idempotency_records";
export type HistoryCollection = "material_movement_events" | "workshop_acknowledgements" |
  "workshop_return_reports" | "receipt_inspections" | "receipt_allocations" |
  "discrepancy_events" | "deadline_snapshots" | "audit_events";

// These wrappers deliberately expose no arbitrary filters, raw collections,
// aggregation, updates or deletes. Specialized commands must define narrow methods.
export function tenantReader(db: Db, name: BusinessCollection | HistoryCollection, context: TenantContext) {
  assertTenantCollection(name);
  const { orgId } = tenantContext(context.orgId);
  const collection = db.collection<TenantDocument>(name);
  return Object.freeze({
    findById(id: string, session?: ClientSession) {
      return collection.findOne({ _id: uuid.parse(id), orgId }, { session });
    },
    list(limit = 25, session?: ClientSession) {
      z.number().int().min(1).max(100).parse(limit);
      return collection.find({ orgId }, { session }).sort({ _id: 1 }).limit(limit).toArray();
    },
  });
}

export function appendOnlyRepository<T extends TenantDocument>(
  db: Db, name: HistoryCollection, context: TenantContext,
) {
  if (!(HISTORY_COLLECTIONS as readonly string[]).includes(name)) throw new Error("An append-only history collection is required.");
  const { orgId } = tenantContext(context.orgId);
  const collection = db.collection<TenantDocument>(name);
  return Object.freeze({
    ...tenantReader(db, name, context),
    async insert(document: Omit<T, "orgId">, session: ClientSession) {
      if (!session.inTransaction()) throw new Error("History inserts require an active transaction.");
      uuid.parse(document._id);
      // orgId is always injected last; never trust a caller's tenant property.
      await collection.insertOne({ ...document, orgId } as T, { session });
    },
  });
}
