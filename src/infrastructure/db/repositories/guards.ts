import type { ClientSession } from "mongodb";
import { z } from "zod";
export const entityId = z.uuid();
export const HISTORY_COLLECTIONS = Object.freeze([
  "material_movement_events", "workshop_acknowledgements", "workshop_return_reports",
  "receipt_inspections", "receipt_allocations", "discrepancy_events", "deadline_snapshots", "audit_events",
] as const);
const mutable = new Set(["organizations", "memberships", "workshops", "challans", "challan_lines", "challan_line_positions", "discrepancies", "workshop_access_grants", "mcp_grants"]);
const tenantCollections = new Set([...mutable, ...HISTORY_COLLECTIONS, "idempotency_records", "mcp_grants"]);
export function assertTenantCollection(name: string) {
  if (!tenantCollections.has(name)) throw new Error("Collection is not available through a tenant repository.");
}
export function requireTransaction(session: ClientSession) {
  if (!session.inTransaction()) throw new Error("Write requires an active transaction.");
}
export function safeFilter(filter: object, orgId: string) {
  for (const [key, value] of Object.entries(filter)) {
    if (key.startsWith("$") || key.includes(".") || (value !== null && typeof value === "object" && !(value instanceof Date)) || value === undefined) {
      throw new Error("Repository filters accept scalar equality fields only.");
    }
    if (key === "orgId" && value !== orgId) throw new Error("Repository tenant cannot be overridden.");
    if (key === "_id" || key.endsWith("Id")) entityId.parse(value);
  }
}
export function safeUpdate(name: string, fields: object) {
  if (!mutable.has(name)) throw new Error("Append-only collection cannot be updated.");
  for (const key of Object.keys(fields)) {
    if (["_id", "orgId", "__proto__", "constructor", "prototype"].includes(key) || key.startsWith("$") || key.includes(".")) {
      throw new Error("Immutable identity or unsafe update field.");
    }
  }
}
