import { Decimal128, type Document, type IndexDescription } from "mongodb";
export const SCHEMA_VERSION = "2026-12-01.3";
const str = { bsonType: "string" };
const uuid = { bsonType: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" };
const when = { bsonType: "date" };
const dec = { bsonType: "decimal" };
const rev = { bsonType: "int", minimum: 1 };
const enumeration = (...values: string[]) => ({ enum: values });
export const schemas: Record<string, { required: string[]; properties: Document; indexes?: IndexDescription[]; global?: boolean }> = {
  organizations: { required: ["name", "ownerName", "businessTimezone", "createdAt", "updatedAt"], properties: { name: str, ownerName: str, businessTimezone: str, createdAt: when, updatedAt: when } },
  users: { global: true, required: ["identityIssuer", "identitySubject", "createdAt", "updatedAt"], properties: { identityIssuer: str, identitySubject: str, createdAt: when, updatedAt: when }, indexes: [{ key: { identityIssuer: 1, identitySubject: 1 }, unique: true }] },
  memberships: { required: ["userId", "role", "status", "createdAt", "updatedAt", "lock"], properties: { userId: uuid, role: enumeration("OWNER"), status: enumeration("ACTIVE", "INACTIVE"), createdAt: when, updatedAt: when, lock: { bsonType: "int", minimum: 0 } }, indexes: [{ key: { orgId: 1, userId: 1 }, unique: true }, { key: { userId: 1 }, unique: true, partialFilterExpression: { status: "ACTIVE" } }] },
  workshops: { required: ["name", "processingType", "status", "createdAt", "updatedAt", "revision"], properties: { name: str, processingType: str, status: enumeration("ACTIVE", "INACTIVE"), createdAt: when, updatedAt: when, revision: rev }, indexes: [{ key: { orgId: 1, status: 1, name: 1 } }] },
  challans: { required: ["lifecycle", "provenance", "revision", "createdAt", "updatedAt"], properties: { lifecycle: enumeration("DRAFT", "ACTIVE", "CLOSED", "CANCELLED"), provenance: enumeration("MANUFACTURER_MANUAL", "MCP_DRAFT"), revision: rev, workshopId: { bsonType: ["string", "null"] }, dispatchSource: { enum: ["PRINCIPAL_PREMISES", "DIRECT_SUPPLIER", null] }, createdAt: when, updatedAt: when }, indexes: [{ key: { orgId: 1, fiscalYear: 1, referenceNumber: 1 }, unique: true, partialFilterExpression: { lifecycle: { $in: ["ACTIVE", "CLOSED"] } } }] },
  challan_lines: { required: ["challanId", "lineIndex", "materialCategory", "isFrozen", "createdAt", "updatedAt"], properties: { challanId: uuid, lineIndex: { bsonType: "int", minimum: 0, maximum: 49 }, unit: { enum: ["PCS", "KG", null] }, materialCategory: enumeration("INPUT", "CAPITAL_GOOD", "EXEMPT", "UNCLASSIFIED"), dispatchedQty: { bsonType: ["decimal", "null"] }, unitValue: { bsonType: ["decimal", "null"] }, isFrozen: { bsonType: "bool" }, createdAt: when, updatedAt: when }, indexes: [{ key: { orgId: 1, challanId: 1, lineIndex: 1 }, unique: true }] },
  material_movement_events: { required: ["challanId", "lineId", "rootEventId", "kind", "qtyDelta", "acceptedDelta", "rejectedDelta", "revision", "eventDate", "provenance", "actorKind", "actorId", "recordedAt"], properties: { challanId: uuid, lineId: uuid, rootEventId: uuid, kind: enumeration("DISPATCH_CONFIRMED", "DISPATCH_ADJUSTED", "PHYSICAL_RECEIPT_CONFIRMED", "PHYSICAL_RECEIPT_ADJUSTED"), qtyDelta: dec, acceptedDelta: dec, rejectedDelta: dec, revision: rev, recordedAt: when }, indexes: [{ key: { orgId: 1, rootEventId: 1, revision: 1 }, unique: true }] },
  workshop_acknowledgements: { required: ["challanId", "lineId", "grantId", "revision", "revisionKind", "acknowledgedQty", "declaredRepName", "receiptDate", "recordedAt"], properties: { challanId: uuid, lineId: uuid, grantId: uuid, revision: rev, revisionKind: enumeration("ORIGINAL", "CORRECTION"), acknowledgedQty: dec, recordedAt: when }, indexes: [{ key: { orgId: 1, lineId: 1, revision: 1 }, unique: true }] },
  workshop_return_reports: { required: ["challanId", "lineId", "grantId", "reportGroupId", "submissionId", "revision", "revisionKind", "claimedQty", "declaredRepName", "returnDispatchDate", "recordedAt"], properties: { challanId: uuid, lineId: uuid, grantId: uuid, reportGroupId: uuid, submissionId: uuid, revision: rev, revisionKind: enumeration("ORIGINAL", "CORRECTION", "WITHDRAWAL"), claimedQty: dec, recordedAt: when }, indexes: [{ key: { orgId: 1, reportGroupId: 1, revision: 1 }, unique: true }] },
  receipt_inspections: { required: ["challanId", "lineId", "reportGroupId", "reportRevisionId", "inspectionState", "explicitlyDisputed", "inspectionDate", "recordedAt"], properties: { challanId: uuid, lineId: uuid, reportGroupId: uuid, reportRevisionId: uuid, inspectionState: enumeration("COMPLETE", "INCOMPLETE"), explicitlyDisputed: { bsonType: "bool" }, recordedAt: when } },
  receipt_allocations: { required: ["challanId", "lineId", "rootEventId", "reportGroupId", "action", "recordedAt"], properties: { challanId: uuid, lineId: uuid, rootEventId: uuid, reportGroupId: uuid, action: enumeration("LINK", "UNLINK"), recordedAt: when } },
  workshop_access_grants: { required: ["challanId", "workshopId", "tokenDigestSha256", "allowedOps", "expiresAt", "revokedAt", "createdAt", "createdByUserId", "lock"], properties: { challanId: uuid, workshopId: uuid, tokenDigestSha256: { bsonType: "string", pattern: "^[0-9a-f]{64}$" }, allowedOps: { bsonType: "array", items: str }, expiresAt: when, revokedAt: { bsonType: ["date", "null"] }, createdAt: when, lock: { bsonType: "int", minimum: 0 } }, indexes: [{ key: { tokenDigestSha256: 1 }, unique: true }] },
  challan_line_positions: { required: ["challanId", "unit", "dispatchedTotal", "acceptedTotal", "rejectedTotal", "outstandingTotal", "workshopClaimedTotal", "workshopPositionState", "projectionVersion", "updatedAt"], properties: { challanId: uuid, unit: enumeration("PCS", "KG"), dispatchedTotal: dec, acceptedTotal: dec, rejectedTotal: dec, outstandingTotal: dec, workshopAckQty: { bsonType: ["decimal", "null"] }, workshopClaimedTotal: dec, workshopPositionState: enumeration("UNKNOWN", "KNOWN", "INCONSISTENT"), projectionVersion: rev, updatedAt: when } },
  discrepancies: { required: ["challanId", "workshopId", "lineId", "fingerprint", "family", "quantity", "estimatedValue", "status", "condition", "evidenceHash", "createdAt", "updatedAt"], properties: { challanId: uuid, workshopId: uuid, lineId: uuid, fingerprint: str, status: enumeration("OPEN", "UNDER_REVIEW", "EXPLAINED", "RECONCILED", "REOPENED"), condition: enumeration("ACTIONABLE", "CLEARED", "PENDING_REVIEW"), createdAt: when, updatedAt: when }, indexes: [{ key: { orgId: 1, challanId: 1, fingerprint: 1 }, unique: true }] },
  discrepancy_events: { required: ["challanId", "discrepancyId", "status", "note", "actorKind", "actorId", "recordedAt"], properties: { challanId: uuid, discrepancyId: uuid, recordedAt: when } },
  audit_events: { required: ["actorKind", "actorId", "action", "targetType", "targetId", "metadata", "recordedAt"], properties: { recordedAt: when, actorKind: enumeration("MANUFACTURER", "WORKSHOP", "MCP", "SYSTEM"), metadata: { bsonType: "object" } }, indexes: [{ key: { orgId: 1, recordedAt: -1, _id: -1 } }] },
  idempotency_records: { required: ["actorScopeKey", "commandType", "idempotencyKey", "payloadHash", "status", "result", "createdAt"], properties: { status: enumeration("COMMITTED"), idempotencyKey: uuid, createdAt: when, result: { bsonType: "object" } }, indexes: [{ key: { orgId: 1, actorScopeKey: 1, commandType: 1, idempotencyKey: 1 }, unique: true }] },
  deadline_snapshots: { required: ["challanId", "policyVersion", "applicability", "basis", "evaluatedAt"], properties: { challanId: uuid, applicability: enumeration("APPLICABLE", "NOT_APPLICABLE", "REQUIRES_REVIEW"), evaluatedAt: when } },
  mcp_grants: { required: ["userId", "membershipId", "grantKey", "status", "issuer", "subject", "resource", "clientId", "authorizationGeneration", "capabilities", "expiresAt", "lock", "createdAt", "updatedAt"], properties: { userId: uuid, membershipId: uuid, grantKey: str, status: enumeration("ACTIVE", "REVOKED"), issuer: str, subject: str, resource: str, clientId: str, authorizationGeneration: str, capabilities: { bsonType: "array", minItems: 1, uniqueItems: true, items: enumeration("mcp:read", "mcp:draft") }, expiresAt: when, lock: { bsonType: "int", minimum: 0 }, revokedAt: when, createdAt: when, updatedAt: when }, indexes: [{ key: { orgId: 1, grantKey: 1 }, unique: true }] },
};

const businessDate = { bsonType: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const nullableDate = { anyOf: [businessDate, { bsonType: "null" }] };
const named = { bsonType: "string", minLength: 1, maxLength: 200 };
const actorKind = enumeration("MANUFACTURER", "WORKSHOP", "MCP", "SYSTEM");
const extra: Record<string, Document> = {
  organizations: { ownerName: named, gstin: { bsonType: "string", maxLength: 15 }, phone: { bsonType: "string", maxLength: 30 }, address: { bsonType: "string", maxLength: 1000 }, businessTimezone: enumeration("Asia/Kolkata") },
  users: { identityIssuer: { bsonType: "string", minLength: 1, maxLength: 2048 }, identitySubject: named, onboardingOperationId: uuid, onboardingPayloadHash: { bsonType: "string", pattern: "^[a-f0-9]{64}$" } },
  workshops: { name: named, processingType: named, contactPerson: { bsonType: "string", maxLength: 200 }, phone: { bsonType: "string", maxLength: 30 }, email: { bsonType: "string", maxLength: 320 }, gstin: { bsonType: "string", maxLength: 15 }, address: { bsonType: "string", maxLength: 1000 }, notes: { bsonType: "string", maxLength: 2000 } },
  challans: { reference: { bsonType: ["string", "null"], maxLength: 64 }, referenceNumber: { bsonType: "string", minLength: 1, maxLength: 64 }, fiscalYear: { bsonType: "string", pattern: "^\\d{4}-\\d{4}$" }, challanDate: nullableDate, dispatchDate: nullableDate, expectedReturnDate: nullableDate, confirmedAt: when, closedAt: when },
  challan_lines: { itemName: { bsonType: ["string", "null"], minLength: 1, maxLength: 200 }, itemCode: { bsonType: "string", maxLength: 100 } },
  material_movement_events: { actorKind, actorId: uuid, aggregateRevision: rev, eventDate: businessDate, provenance: enumeration("MANUFACTURER_MANUAL", "MCP_DRAFT", "WORKSHOP_LINK", "MANUFACTURER_IMPORTED", "SYSTEM") },
  workshop_acknowledgements: { actorKind: enumeration("WORKSHOP"), actorId: uuid, aggregateRevision: rev, declaredRepName: named, receiptDate: businessDate },
  workshop_return_reports: { actorKind: enumeration("WORKSHOP"), actorId: uuid, aggregateRevision: rev, declaredRepName: named, returnDispatchDate: businessDate, returnReference: { bsonType: "string", maxLength: 64 } },
  receipt_inspections: { actorKind: enumeration("MANUFACTURER"), actorId: uuid, aggregateRevision: rev, inspectionDate: businessDate },
  receipt_allocations: { actorKind: enumeration("MANUFACTURER"), actorId: uuid, aggregateRevision: rev },
  workshop_access_grants: { createdByUserId: uuid, allowedOps: { bsonType: "array", minItems: 1, uniqueItems: true, items: enumeration("READ", "ACKNOWLEDGE", "REPORT_RETURN") } },
  discrepancies: { family: enumeration("ACK_MISMATCH", "RETURN_MISMATCH", "UNMATCHED_RECEIPT", "OVER_RETURN_CLAIM", "UNIT_MISMATCH", "CONFLICTING_TRANSACTION", "AGGREGATE_INCONSISTENCY"), quantity: { bsonType: "string", pattern: "^(0|[1-9]\\d*)(\\.\\d{1,3})?$" }, estimatedValue: { bsonType: ["string", "null"], pattern: "^\\d+\\.\\d{2}$" }, evidenceHash: { bsonType: "string", pattern: "^[a-f0-9]{64}$" } },
  discrepancy_events: { actorKind, actorId: uuid, status: enumeration("OPEN", "UNDER_REVIEW", "EXPLAINED", "RECONCILED", "REOPENED"), note: { bsonType: "string", minLength: 1, maxLength: 1000 }, evidence: { bsonType: "object" } },
  audit_events: { actorId: uuid, targetId: uuid, targetType: named, action: named, challanId: uuid },
  idempotency_records: { actorScopeKey: named, commandType: named, payloadHash: { bsonType: "string", pattern: "^[a-f0-9]{64}$" } },
  deadline_snapshots: { policyVersion: named, basis: enumeration("DISPATCH_DATE", "WORKSHOP_RECEIPT_DATE", "UNKNOWN") },
};
const extraIndexes: Record<string, IndexDescription[]> = {
  challans: [{ key: { orgId: 1, lifecycle: 1, _id: 1 } }, { key: { orgId: 1, workshopId: 1, lifecycle: 1, _id: 1 } }, { key: { orgId: 1, referenceNumber: 1, fiscalYear: 1 } }],
  workshops: [{ key: { orgId: 1, status: 1, _id: 1 } }],
  discrepancies: [{ key: { orgId: 1, status: 1, _id: 1 } }, { key: { orgId: 1, workshopId: 1, _id: 1 } }],
  challan_line_positions: [{ key: { orgId: 1, lifecycle: 1, _id: 1 } }, { key: { orgId: 1, workshopId: 1, lifecycle: 1, _id: 1 } }, { key: { orgId: 1, lifecycle: 1, outstandingTotal: 1, _id: 1 } }],
  mcp_grants: [{ key: { orgId: 1, userId: 1, status: 1 } }],
  workshop_access_grants: [{ key: { orgId: 1, challanId: 1, revokedAt: 1 } }],
  material_movement_events: [{ key: { orgId: 1, challanId: 1, lineId: 1, recordedAt: 1 } }],
  audit_events: [{ key: { orgId: 1, targetType: 1, targetId: 1, recordedAt: -1 } }],
};
type DecimalRule = { field: string; scale: number; signed?: boolean; cumulative?: boolean };
const decimals: Record<string, DecimalRule[]> = {
  challan_lines: [{ field: "dispatchedQty", scale: 3 }, { field: "unitValue", scale: 4 }],
  material_movement_events: ["qtyDelta", "acceptedDelta", "rejectedDelta"].map(field => ({ field, scale: 3, signed: true })),
  workshop_acknowledgements: [{ field: "acknowledgedQty", scale: 3 }],
  workshop_return_reports: [{ field: "claimedQty", scale: 3 }],
  challan_line_positions: ["dispatchedTotal", "acceptedTotal", "rejectedTotal", "outstandingTotal", "workshopAckQty", "workshopClaimedTotal"].map(field => ({ field, scale: 3, cumulative: true })),
};
function decimalConstraint(rule: DecimalRule): Document {
  const field = `$${rule.field}`;
  const max = Decimal128.fromString(rule.scale === 4 ? "99999999.9999" : "999999999.999");
  const checks: Document[] = [
    { $regexMatch: { input: { $toString: field }, regex: `^${rule.signed ? "-?" : ""}\\d+(?:\\.\\d{1,${rule.scale}})?$` } },
    { $gte: [field, rule.signed ? Decimal128.fromString("-999999999.999") : Decimal128.fromString("0")] },
  ];
  if (!rule.cumulative) checks.push({ $lte: [field, max] });
  if (rule.scale === 3) checks.push({ $cond: [{ $eq: ["$unit", "PCS"] }, { $eq: [{ $mod: [field, Decimal128.fromString("1")] }, Decimal128.fromString("0")] }, true] });
  return { $cond: [{ $in: [{ $type: field }, ["missing", "null"]] }, true, { $cond: [{ $eq: [{ $type: field }, "decimal"] }, { $and: checks }, false] }] };
}
export type CollectionDefinition = { name: string; validator: Document; indexes: IndexDescription[] };
export function collectionDefinitions(): CollectionDefinition[] {
  return [
    ...Object.entries(schemas).map(([name, spec]) => {
      const properties = { _id: uuid, ...(spec.global ? {} : { orgId: uuid }), ...spec.properties, ...extra[name] };
      const jsonSchema = { $jsonSchema: { bsonType: "object", required: ["_id", ...(spec.global ? [] : ["orgId"]), ...spec.required], properties } };
      const numeric = (decimals[name] ?? []).map(decimalConstraint);
      return { name, validator: numeric.length ? { $and: [jsonSchema, { $expr: { $and: numeric } }] } : jsonSchema,
        indexes: [
          ...(!spec.global ? [{ key: { orgId: 1, _id: 1 } as Record<string, 1>, unique: true }] : []),
          ...(spec.properties.challanId ? [{ key: { orgId: 1, challanId: 1, recordedAt: 1, _id: 1 } as Record<string, 1> }] : []),
          ...(spec.indexes ?? []), ...(extraIndexes[name] ?? []),
        ],
      };
    }),
    { name: "rate_limits", validator: { $jsonSchema: { bsonType: "object", required: ["_id", "count", "expiresAt"], properties: { _id: str, count: { bsonType: "int", minimum: 1 }, expiresAt: when } } }, indexes: [{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }] },
    { name: "platform_schema", validator: {}, indexes: [] },
  ];
}
