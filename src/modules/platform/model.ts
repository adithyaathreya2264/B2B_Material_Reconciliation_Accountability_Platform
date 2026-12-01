import type { Decimal128 } from "mongodb";
import type { Unit } from "../materials/domain/decimal";
import type { reconcileLine } from "../reconciliation/domain/reconcile";
import type { deadlineAssessment } from "./deadlines";
export type Base = { _id: string; orgId: string };
export type Profile = { name: string; ownerName?: string; phone?: string; gstin?: string; address?: string };
export type Organization = Base & Profile & { businessTimezone: string; createdAt: Date; updatedAt: Date };
export type Membership = Base & { userId: string; role: "OWNER"; status: "ACTIVE" | "INACTIVE"; createdAt: Date; updatedAt: Date; lock: number };
export type User = { _id: string; identitySubject: string; identityIssuer: string; onboardingOperationId?: string; onboardingPayloadHash?: string; createdAt: Date; updatedAt: Date };
export type Workshop = Base & { name: string; processingType: string; contactPerson?: string; phone?: string; email?: string; gstin?: string; address?: string; notes?: string; status: "ACTIVE" | "INACTIVE"; createdAt: Date; updatedAt: Date; revision: number };
export type Challan = Base & {
  workshopId: string | null; reference: string | null; referenceNumber?: string; fiscalYear?: string;
  challanDate: string | null; dispatchDate: string | null; dispatchSource: "PRINCIPAL_PREMISES" | "DIRECT_SUPPLIER" | null;
  expectedReturnDate: string | null; processingDescription?: string; sourceDocumentRef?: string; notes?: string;
  provenance: "MANUFACTURER_MANUAL" | "MCP_DRAFT"; lifecycle: "DRAFT" | "ACTIVE" | "CLOSED" | "CANCELLED";
  revision: number; createdAt: Date; updatedAt: Date; confirmedAt?: Date; closedAt?: Date;
};
export type MaterialLine = Base & { challanId: string; lineIndex: number; itemName: string | null; itemCode?: string; unit: Unit | null; materialCategory: string; dispatchedQty: Decimal128 | null; unitValue: Decimal128 | null; processingInstructions?: string; notes?: string; isFrozen: boolean; createdAt: Date; updatedAt: Date };
export type EventBase = Base & { challanId: string; lineId: string; aggregateRevision: number; actorKind: string; actorId: string; recordedAt: Date; reason?: string };
export type Movement = EventBase & { rootEventId: string; kind: "DISPATCH_CONFIRMED" | "DISPATCH_ADJUSTED" | "PHYSICAL_RECEIPT_CONFIRMED" | "PHYSICAL_RECEIPT_ADJUSTED"; qtyDelta: Decimal128; acceptedDelta: Decimal128; rejectedDelta: Decimal128; revision: number; eventDate: string; rejectionReason?: string; provenance: string };
export type Acknowledgement = EventBase & { grantId: string; revision: number; revisionKind: string; acknowledgedQty: Decimal128; declaredRepName: string; receiptDate: string; notes?: string };
export type Report = EventBase & { grantId: string; reportGroupId: string; submissionId: string; revision: number; revisionKind: "ORIGINAL" | "CORRECTION" | "WITHDRAWAL"; claimedQty: Decimal128; declaredRepName: string; returnDispatchDate: string; returnReference?: string; notes?: string };
export type Inspection = EventBase & { reportGroupId: string; reportRevisionId: string; inspectionState: "COMPLETE" | "INCOMPLETE"; explicitlyDisputed: boolean; inspectionDate: string };
export type Allocation = EventBase & { rootEventId: string; reportGroupId: string; action: "LINK" | "UNLINK" };
export type Grant = Base & { challanId: string; workshopId: string; tokenDigestSha256: string; allowedOps: string[]; expiresAt: Date; revokedAt: Date | null; createdAt: Date; createdByUserId: string; lock: number };
export type Audit = Base & { actorKind: string; actorId: string; action: string; targetType: string; targetId: string; challanId?: string; metadata: Record<string, unknown>; recordedAt: Date };
export type Discrepancy = Base & { challanId: string; workshopId: string; lineId: string; fingerprint: string; family: string; quantity: string; estimatedValue: string | null; status: "OPEN" | "UNDER_REVIEW" | "EXPLAINED" | "RECONCILED" | "REOPENED"; condition: "ACTIONABLE" | "CLEARED" | "PENDING_REVIEW"; evidenceHash: string; semanticVersion?: 2; createdAt: Date; updatedAt: Date };
export type DiscrepancyEvent = Base & { challanId: string; discrepancyId: string; status: string; note: string; actorKind: string; actorId: string; evidence?: Record<string, unknown>; recordedAt: Date };
export type Position = Base & { challanId: string; unit: Unit; dispatchedTotal: Decimal128; acceptedTotal: Decimal128; rejectedTotal: Decimal128; outstandingTotal: Decimal128; workshopAckQty: Decimal128 | null; workshopClaimedTotal: Decimal128; workshopPositionState: string; projectionVersion: number; updatedAt: Date; current?: ReturnType<typeof reconcileLine>; workshopId?: string; lifecycle?: Challan["lifecycle"]; reference?: string | null; materialName?: string | null; unitMaterialValue?: string | null; dispatchDate?: string | null; expectedReturnDate?: string | null; deadlines?: ReturnType<typeof deadlineAssessment>[] };
export type Idempotency = Base & { actorScopeKey: string; commandType: string; idempotencyKey: string; payloadHash: string; status: "COMMITTED"; result: Record<string, unknown>; createdAt: Date };
export type Deadline = Base & { challanId: string; policyVersion: string; applicability: string; basis: string; evaluatedAt: Date; before?: unknown[]; after?: unknown[]; reason?: string };
export type McpGrant = Base & { userId: string; membershipId: string; grantKey: string; status: "ACTIVE" | "REVOKED"; issuer: string; subject: string; resource: string; clientId: string; authorizationGeneration: string; capabilities: ("mcp:read" | "mcp:draft")[]; expiresAt: Date; lock: number; createdAt: Date; updatedAt: Date; revokedAt?: Date; authorizationState?: "PENDING" | "APPROVED" | "REVOKED"; credentialBindingVersion?: 1 };
export interface Collections {
  organizations: Organization; users: User; memberships: Membership; workshops: Workshop;
  challans: Challan; challan_lines: MaterialLine; material_movement_events: Movement;
  workshop_acknowledgements: Acknowledgement; workshop_return_reports: Report;
  receipt_inspections: Inspection; receipt_allocations: Allocation; workshop_access_grants: Grant;
  audit_events: Audit; discrepancies: Discrepancy; discrepancy_events: DiscrepancyEvent;
  challan_line_positions: Position; idempotency_records: Idempotency; deadline_snapshots: Deadline; mcp_grants: McpGrant;
}
export type Actor = { kind: "MANUFACTURER"; userId: string; membershipId: string; orgId: string } |
  { kind: "MCP"; userId: string; membershipId: string; orgId: string; grantId: string; issuer: string; subject: string; resource: string; clientId: string; authorizationGeneration: string } |
  { kind: "WORKSHOP"; grantId: string; orgId: string; challanId: string; workshopId: string };
