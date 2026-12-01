import { createHash, randomBytes, randomUUID } from "node:crypto";
import { MongoClient, type Db } from "mongodb";
import { repository, identityInsert, identityState, type Repository } from "@/infrastructure/db/repositories/platform";
import type { Actor, Challan, Discrepancy, EventBase } from "./model";
import { requireState as guard } from "./errors";
import { bson, loadEvidence } from "./evidence";
import { money, quantity, unitValue } from "../materials/domain/decimal";
import * as v from "./validation";
import { actorInput, normalizeReference, numbering, WORKSHOP_MAX_LINK_SECONDS } from "./policy";
import { getApplicationOrigin } from "@/infrastructure/config";
import { draftIssues } from "./draft-review";
import { semanticBasis } from "../reconciliation/domain/evidence-basis";
import { recordTransactionAttempt } from "@/infrastructure/http/observability";
import { reportingProjections } from "./projections";
import { deadlineRows } from "./queries";
import { DEADLINE_POLICY } from "./deadlines";

function canonical(input: unknown): string {
  if (Array.isArray(input)) return `[${input.map(canonical).join(",")}]`;
  if (input && typeof input === "object") return `{${Object.entries(input).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => JSON.stringify(key) + ":" + canonical(value)).join(",")}}`;
  return JSON.stringify(input);
}
export const digest = (input: string) => createHash("sha256").update(input).digest("hex");
const hash = (input: unknown) => digest(canonical(input));
const actorId = (actor: Actor) => actor.kind === "MANUFACTURER" ? actor.userId : actor.grantId;
const now = () => new Date();
export class Platform {
  constructor(public readonly db: Db, public readonly client: MongoClient) {}
  async read<T>(actor: Actor, query: (repo: Repository) => Promise<T>): Promise<T> {
    actorInput.parse(actor);
    const session = this.client.startSession();
    try { return await session.withTransaction(async () => {
      recordTransactionAttempt();
      const repo = repository(this.db, actor, session);
      await this.authorize(repo, actor, false);
      return query(repo);
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }); }
    finally { await session.endSession(); }
  }
  async authorize(repo: Repository, actor: Actor, lock: boolean, command?: string) {
    if (actor.kind === "MANUFACTURER" || actor.kind === "MCP") {
      const membership = lock ? await repo.lockMembership(actor.membershipId, actor.userId) : await repo.one("memberships", { _id: actor.membershipId, userId: actor.userId, status: "ACTIVE" });
      guard(membership, "ACCESS_DENIED", "Workspace access is unavailable.", 403);
      if (actor.kind === "MCP") {
        const grant = lock ? await repo.lockMcpGrant(actor.grantId) : await repo.one("mcp_grants", { _id: actor.grantId, status: "ACTIVE" });
        guard(grant && grant.expiresAt > now() && grant.userId === actor.userId && grant.membershipId === actor.membershipId && grant.issuer === actor.issuer && grant.subject === actor.subject && grant.resource === actor.resource && grant.clientId === actor.clientId && grant.authorizationGeneration === actor.authorizationGeneration, "ACCESS_DENIED", "This Claude connection is unavailable or revoked.", 403);
        const capability = !lock ? "mcp:read" : command === "draft:create" ? "mcp:draft" : null;
        guard(capability && grant.capabilities.includes(capability), "ACCESS_DENIED", "This Claude connection does not permit the requested operation.", 403);
      }
    } else {
      const grant = lock ? await repo.lockGrant(actor.grantId, actor.challanId) : await repo.one("workshop_access_grants", { _id: actor.grantId, challanId: actor.challanId });
      guard(grant && !grant.revokedAt && grant.expiresAt > now() && grant.workshopId === actor.workshopId, "ACCESS_EXPIRED", "This workshop access has expired or been revoked.", 401);
      const required = !lock ? "READ" : command?.startsWith("WORKSHOP_ACK") ? "ACKNOWLEDGE" : command?.startsWith("WORKSHOP_RETURN_REPORTED:") || command?.startsWith("WORKSHOP_REPORT_REVISED:") ? "REPORT_RETURN" : null;
      guard(required && grant.allowedOps.includes(required), "ACCESS_DENIED", "This workshop link does not permit the requested operation.", 403);
    }
  }
  async onboard(identityIssuer: string, identitySubject: string, input: unknown, operationId: string = randomUUID()) {
    v.id.parse(operationId); v.text(2048).parse(identityIssuer); v.text(200).parse(identitySubject);
    const profile = v.profile.parse(input);
    const payloadHash = hash(profile);
    const session = this.client.startSession();
    const existingWorkspace = async () => {
      const { user, membership } = await identityState(this.db, identityIssuer, identitySubject, session);
      if (!user) return null;
      guard(membership, "ACCESS_DENIED", "Workspace membership is inactive. Contact the owner.", 403);
      guard(user.onboardingOperationId !== operationId || user.onboardingPayloadHash === payloadHash, "IDEMPOTENCY_CONFLICT", "This onboarding operation key was used with different input.");
      return { orgId: membership.orgId };
    };
    try { return await session.withTransaction(async () => {
      recordTransactionAttempt();
      const existing = await existingWorkspace();
      if (existing) return existing;
      const userId = randomUUID(), orgId = randomUUID(), timestamp = now();
      await identityInsert(this.db, { _id: userId, identityIssuer, identitySubject, onboardingOperationId: operationId, onboardingPayloadHash: payloadHash, createdAt: timestamp, updatedAt: timestamp }, session);
      const repo = repository(this.db, { orgId }, session);
      await repo.insert("organizations", { _id: orgId, ...profile, businessTimezone: "Asia/Kolkata", createdAt: timestamp, updatedAt: timestamp });
      await repo.insert("memberships", { _id: randomUUID(), userId, role: "OWNER", status: "ACTIVE", lock: 0, createdAt: timestamp, updatedAt: timestamp });
      await repo.insert("audit_events", { _id: randomUUID(), actorKind: "MANUFACTURER", actorId: userId, action: "ORGANIZATION_CREATED", targetType: "organization", targetId: orgId, metadata: {}, recordedAt: timestamp });
      return { orgId };
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }); }
    catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        const existing = await existingWorkspace();
        if (existing) return existing;
      }
      throw error;
    }
    finally { await session.endSession(); }
  }
  async execute(actor: Actor, command: string, operationId: string, payload: unknown, execute: (repo: Repository) => Promise<Record<string, unknown>>) {
    actorInput.parse(actor);
    v.id.parse(operationId);
    const payloadHash = hash(payload);
    const scope = `${actor.kind}:${actorId(actor)}`;
    const session = this.client.startSession();
    try { return await session.withTransaction(async () => {
      recordTransactionAttempt();
      const repo = repository(this.db, actor, session, true);
      // Both first execution and successful replay serialize against revocation.
      await this.authorize(repo, actor, true, command);
      const prior = await repo.one("idempotency_records", { actorScopeKey: scope, commandType: command, idempotencyKey: operationId });
      if (prior) {
        guard(prior.payloadHash === payloadHash, "IDEMPOTENCY_CONFLICT", "This operation key was already used for different input.");
        return { ...prior.result, replayed: true };
      }
      const result = await execute(repo);
      const safe = { ...result };
      delete safe.shareUrl;
      await repo.insert("idempotency_records", { _id: randomUUID(), actorScopeKey: scope, commandType: command, idempotencyKey: operationId, payloadHash, status: "COMMITTED", result: safe, createdAt: now() });
      await repo.flush();
      return result;
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, readPreference: "primary", maxCommitTimeMS: 10000 }); }
    finally { await session.endSession(); }
  }
  async lock(repo: Repository, actor: Actor, challanId: string, expectedRevision: string, allowed: Challan["lifecycle"][] = ["ACTIVE"]) {
    v.id.parse(challanId); v.revision.parse(expectedRevision);
    if (actor.kind === "WORKSHOP") guard(actor.challanId === challanId, "RECORD_UNAVAILABLE", "Record unavailable.", 404);
    const updated = await repo.lockChallan(challanId, Number(expectedRevision));
    if (!updated) {
      const before = await repo.one("challans", { _id: challanId });
      guard(before, "RECORD_UNAVAILABLE", "Challan unavailable.", 404);
      guard(allowed.includes(before.lifecycle), "INVALID_LIFECYCLE", "This operation is unavailable in the current challan state.");
      guard(false, "REVISION_CONFLICT", "This challan has changed. Refresh before submitting again.");
    }
    guard(allowed.includes(updated.lifecycle), "INVALID_LIFECYCLE", "This operation is unavailable in the current challan state.");
    return updated;
  }
  event(actor: Actor, challan: Challan, lineId: string, reason?: string): Omit<EventBase, "orgId"> {
    return { _id: randomUUID(), challanId: challan._id, lineId, aggregateRevision: challan.revision, actorKind: actor.kind, actorId: actorId(actor), recordedAt: now(), ...(reason ? { reason } : {}) };
  }
  async audit(repo: Repository, actor: Actor, action: string, targetId: string, challanId?: string, metadata: Record<string, unknown> = {}) {
    await repo.insert("audit_events", { _id: randomUUID(), actorKind: actor.kind, actorId: actorId(actor), action, targetType: challanId ? "challan" : "workspace", targetId, ...(challanId ? { challanId } : {}), metadata, recordedAt: now() });
  }
  assertManufacturer(actor: Actor): asserts actor is Extract<Actor, { kind: "MANUFACTURER" }> {
    guard(actor.kind === "MANUFACTURER", "ACCESS_DENIED", "Manufacturer access is required.", 403);
  }
  assertWorkshop(actor: Actor): asserts actor is Extract<Actor, { kind: "WORKSHOP" }> {
    guard(actor.kind === "WORKSHOP", "ACCESS_DENIED", "Workshop access is required.", 403);
  }
  async revokeMcp(actor: Actor, operation: string) {
    this.assertManufacturer(actor);
    return this.execute(actor, "mcp:revoke-all", operation, {}, async repo => {
      const grants = await repo.find("mcp_grants", { userId: actor.userId });
      const revokedAt = now();
      for (const grant of grants.filter(g => g.status === "ACTIVE" || g.authorizationState === "PENDING")) await repo.set("mcp_grants", grant._id, { status: "REVOKED", authorizationState: "REVOKED", revokedAt, updatedAt: revokedAt });
      await this.audit(repo, actor, "MCP_ACCESS_REVOKED", actor.userId, undefined, { revokedCount: grants.filter(g => g.status === "ACTIVE").length });
      return { disconnected: true, revokedAt: revokedAt.toISOString(), providerRevocation: "NOT_ESTABLISHED", reconnectRequiresFreshAuthorization: true };
    });
  }
  async saveWorkshop(actor: Actor, operation: string, input: unknown, workshopId?: string) {
    this.assertManufacturer(actor);
    const fields = v.workshopInput.parse(input);
    return this.execute(actor, `workshop:${workshopId ?? "create"}`, operation, fields, async repo => {
      const id = workshopId ? v.id.parse(workshopId) : randomUUID();
      if (workshopId) {
        guard(await repo.one("workshops", { _id: id }), "RECORD_UNAVAILABLE", "Workshop unavailable.", 404);
        await repo.set("workshops", id, { ...fields, updatedAt: now() });
      } else await repo.insert("workshops", { _id: id, ...fields, status: "ACTIVE", revision: 1, createdAt: now(), updatedAt: now() });
      await this.audit(repo, actor, workshopId ? "WORKSHOP_UPDATED" : "WORKSHOP_CREATED", id);
      return { workshopId: id };
    });
  }
  async workshopStatus(actor: Actor, operation: string, workshopId: string, status: "ACTIVE" | "INACTIVE") {
    this.assertManufacturer(actor);
    return this.execute(actor, `workshop-status:${workshopId}`, operation, { status }, async repo => {
      guard(await repo.one("workshops", { _id: workshopId }), "RECORD_UNAVAILABLE", "Workshop unavailable.", 404);
      await repo.set("workshops", workshopId, { status, updatedAt: now() });
      await this.audit(repo, actor, "WORKSHOP_STATUS_CHANGED", workshopId, undefined, { status });
      return { workshopId, status };
    });
  }
  async saveDraft(actor: Actor, operation: string, input: unknown, challanId?: string) {
    guard(actor.kind === "MANUFACTURER" || actor.kind === "MCP" && !challanId, "ACCESS_DENIED", "Draft creation requires manufacturer or authorized Claude access.", 403);
    const fields = challanId ? v.editDraftInput.parse(input) : v.draftInput.parse(input);
    if (fields.reference != null) normalizeReference(fields.reference);
    return this.execute(actor, `draft:${challanId ?? "create"}`, operation, fields, async repo => {
      if (fields.workshopId) guard(await repo.one("workshops", { _id: fields.workshopId }), "RECORD_UNAVAILABLE", "Workshop unavailable.", 404);
      const timestamp = now();
      const challan = challanId ? await this.lock(repo, actor, challanId, (fields as vtypeEdit).expectedRevision, ["DRAFT"]) : null;
      const id = challan?._id ?? randomUUID();
      const oldLines = challan ? await repo.find("challan_lines", { challanId: id }) : [];
      const header = { reference: fields.reference ?? null, workshopId: fields.workshopId ?? null, challanDate: fields.challanDate ?? null, dispatchDate: fields.dispatchDate ?? null, dispatchSource: fields.dispatchSource ?? null, expectedReturnDate: fields.expectedReturnDate ?? null, processingDescription: fields.processingDescription, sourceDocumentRef: fields.sourceDocumentRef, notes: fields.notes, updatedAt: timestamp };
      if (challan) {
        await repo.set("challans", id, Object.fromEntries(Object.entries(header).filter(([key]) => key === "updatedAt" || key in fields)));
        if (fields.lines !== undefined) await repo.removeDraftLines(id);
      }
      else await repo.insert("challans", { _id: id, ...header, lifecycle: "DRAFT", provenance: actor.kind === "MCP" ? "MCP_DRAFT" : "MANUFACTURER_MANUAL", revision: 1, createdAt: timestamp });
      const lineIds = new Set<string>(fields.lines === undefined ? oldLines.map(l => l._id) : []);
      for (const [index, line] of (fields.lines ?? []).entries()) {
        if (line.lineId) guard(oldLines.some(l => l._id === line.lineId), "VALIDATION_FAILED", "Unknown draft line.", 422);
        const lineId = line.lineId ?? randomUUID();
        guard(!lineIds.has(lineId), "VALIDATION_FAILED", "Duplicate draft line.", 422); lineIds.add(lineId);
        await repo.insert("challan_lines", { _id: lineId, challanId: id, lineIndex: index, itemName: line.materialName ?? null, itemCode: line.materialCode, unit: line.unit ?? null, materialCategory: line.category, dispatchedQty: line.quantity != null ? bson(line.quantity) : null, unitValue: line.unitMaterialValue != null ? bson(line.unitMaterialValue) : null, processingInstructions: line.processingInstructions, notes: line.notes, isFrozen: false, createdAt: oldLines.find(l => l._id === lineId)?.createdAt ?? timestamp, updatedAt: timestamp });
      }
      await this.audit(repo, actor, challan ? "DRAFT_UPDATED" : "DRAFT_CREATED", id, id);
      const saved = (await repo.one("challans", { _id: id }))!;
      if (saved.reference && saved.challanDate) await repo.set("challans", id, numbering(saved.reference, saved.challanDate));
      const savedLines = await repo.find("challan_lines", { challanId: id });
      const workshop = saved.workshopId ? await repo.one("workshops", { _id: saved.workshopId }) : null;
      const warnings: { code: string; message: string; challanId: string }[] = [];
      if (saved.reference && saved.challanDate) {
        const current = numbering(saved.reference, saved.challanDate);
        for (const other of await repo.find("challans", current)) {
          if (other._id === id || !other.reference || !other.challanDate || other.lifecycle === "CANCELLED") continue;
          const context = numbering(other.reference, other.challanDate);
          if (context.fiscalYear === current.fiscalYear && context.referenceNumber === current.referenceNumber) warnings.push({ code: "DUPLICATE_CHALLAN_REFERENCE", message: "Another challan uses this reference in the same financial year. Only one can be confirmed.", challanId: other._id });
        }
      }
      return { challanId: id, lifecycle: "DRAFT", revision: String(challan?.revision ?? 1), lineIds: [...lineIds], validationIssues: draftIssues(saved, savedLines, workshop?.status === "ACTIVE"), warnings, appUrl: `${getApplicationOrigin()}/challans/${id}`, reviewRequired: true };
    });
  }
  async confirm(actor: Actor, operation: string, challanId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.commandRevision.parse(input);
    return this.execute(actor, `confirm:${challanId}`, operation, fields, async repo => {
      const c = await this.lock(repo, actor, challanId, fields.expectedRevision, ["DRAFT"]);
      guard(c.reference && c.workshopId && c.challanDate && c.dispatchDate && c.dispatchSource, "INCOMPLETE_DRAFT", "Complete the challan reference, workshop, dates and dispatch source.", 422);
      guard(c.dispatchDate <= v.businessToday() && c.challanDate <= v.businessToday(), "VALIDATION_FAILED", "Actual dispatch and challan dates cannot be in the future.", 422);
      guard(!c.expectedReturnDate || c.expectedReturnDate >= c.dispatchDate, "VALIDATION_FAILED", "Expected return must be on or after dispatch.", 422);
      guard(await repo.lockWorkshop(c.workshopId), "WORKSHOP_INACTIVE", "An active workshop is required for dispatch confirmation.");
      const lines = await repo.find("challan_lines", { challanId });
      guard(lines.length >= 1 && lines.length <= 50, "INCOMPLETE_DRAFT", "A dispatch requires 1–50 material lines.", 422);
      const referencePolicy = numbering(c.reference, c.challanDate);
      for (const line of lines) {
        guard(line.itemName && line.unit && line.dispatchedQty, "INCOMPLETE_DRAFT", "Complete each material name, unit and quantity.", 422);
        quantity(line.dispatchedQty.toString(), line.unit, true);
        const event = this.event(actor, c, line._id);
        await repo.insert("material_movement_events", { ...event, rootEventId: event._id, kind: "DISPATCH_CONFIRMED", qtyDelta: line.dispatchedQty, acceptedDelta: bson("0"), rejectedDelta: bson("0"), revision: 1, eventDate: c.dispatchDate, provenance: "MANUFACTURER_MANUAL" });
        await repo.set("challan_lines", line._id, { isFrozen: true, updatedAt: now() });
      }
      await repo.set("challans", challanId, { lifecycle: "ACTIVE", ...referencePolicy, confirmedAt: now() });
      await this.audit(repo, actor, "DISPATCH_CONFIRMED", challanId, challanId);
      const evidence = await this.synchronize(repo, actor, { ...c, lifecycle: "ACTIVE" });
      const assessments = deadlineRows({ ...c, lifecycle: "ACTIVE" }, evidence.lines, evidence.effective);
      await repo.insert("deadline_snapshots", { _id: randomUUID(), challanId, policyVersion: DEADLINE_POLICY, applicability: assessments.every(d => d.applicability === "NOT_APPLICABLE") ? "NOT_APPLICABLE" : assessments.some(d => d.applicability === "REQUIRES_REVIEW") ? "REQUIRES_REVIEW" : "APPLICABLE", basis: c.dispatchSource === "DIRECT_SUPPLIER" ? "WORKSHOP_RECEIPT_DATE" : "DISPATCH_DATE", evaluatedAt: now(), after: assessments });
      return { challanId, revision: String(c.revision), lifecycle: "ACTIVE" };
    });
  }
  async synchronize(repo: Repository, actor: Actor, challan: Challan) {
    const evidence = await loadEvidence(repo, challan);
    for (const e of evidence.effective) {
      for (const report of e.reports.filter(r => !r.withdrawn)) {
        guard(!e.acknowledgement || e.acknowledgement.receiptDate <= report.returnDispatchDate, "CORRECTION_CONFLICT", "Acknowledged receipt cannot be after an active return dispatch.");
        guard(e.receipts.filter(r => r.reportId === report.id).every(r => r.receiptDate >= report.returnDispatchDate), "CORRECTION_CONFLICT", "A linked physical receipt cannot precede its reported return dispatch.");
      }
    }
    const old = await repo.find("discrepancies", { challanId: challan._id });
    const previousEvidence = old.some(d => d.semanticVersion !== 2) ? await repo.find("discrepancy_events", { challanId: challan._id }) : [];
    const current = new Set<string>();
    for (const projection of reportingProjections(challan, evidence)) await repo.set("challan_line_positions", projection.lineId, projection.fields, true);
    for (const e of evidence.effective) {
      const p = e.position;
      for (const conflict of p.conflicts) {
        current.add(conflict.fingerprint);
        const prior = old.find(d => d.fingerprint === conflict.fingerprint);
        const basis = conflict.family === "ACK_MISMATCH" ? { acknowledgement: e.acknowledgement, dispatched: p.dispatched } : conflict.family === "RETURN_MISMATCH" ? { report: e.reports.find(r => conflict.fingerprint.endsWith(r.id)), receipts: e.receipts.filter(r => conflict.fingerprint.endsWith(r.reportId ?? "__")) } : { quantity: conflict.quantity };
        const materialHash = (input: unknown) => hash({ fingerprint: conflict.fingerprint, family: conflict.family, quantity: conflict.quantity, basis: semanticBasis(conflict.family, input) });
        const evidenceHash = materialHash(basis);
        const priorBasis = prior && previousEvidence.filter(e => e.discrepancyId === prior._id && e.evidence?.basis).at(-1)?.evidence?.basis;
        const unchanged = prior && (prior.evidenceHash === evidenceHash || prior.quantity === conflict.quantity && priorBasis && materialHash(priorBasis) === materialHash(basis));
        const status: Discrepancy["status"] = !prior ? "OPEN" : unchanged && prior.condition === "ACTIONABLE" ? prior.status : prior.status === "RECONCILED" || prior.status === "EXPLAINED" ? "REOPENED" : prior.status;
        const id = prior?._id ?? randomUUID();
        const data = { challanId: challan._id, workshopId: challan.workshopId!, lineId: e.line._id, ...conflict, status, condition: "ACTIONABLE" as const, evidenceHash, semanticVersion: 2 as const, updatedAt: now() };
        if (prior && (prior.evidenceHash !== evidenceHash || prior.status !== status || prior.condition !== "ACTIONABLE" || prior.estimatedValue !== conflict.estimatedValue)) await repo.set("discrepancies", id, data);
        else if (!prior) await repo.insert("discrepancies", { _id: id, ...data, createdAt: now() });
        if (!prior || !unchanged || prior.status !== status || prior.condition !== "ACTIONABLE") await repo.insert("discrepancy_events", { _id: randomUUID(), challanId: challan._id, discrepancyId: id, status, note: "Material evidence updated.", evidence: { ...conflict, basis, evidenceHash, semanticVersion: 2 }, actorKind: actor.kind, actorId: actorId(actor), recordedAt: now() });
      }
    }
    for (const prior of old.filter(d => !current.has(d.fingerprint) && d.condition !== "CLEARED")) {
      const e = evidence.effective.find(e => e.line._id === prior.lineId);
      const pendingReport = prior.family === "RETURN_MISMATCH" ? e?.position.returnStates.find(r => prior.fingerprint.endsWith(r.reportId) && r.difference !== "0" && ["AWAITING_RECEIPT", "PARTIALLY_MATCHED"].includes(r.status)) : undefined;
      const pending = Boolean(pendingReport);
      const condition = pending ? "PENDING_REVIEW" : "CLEARED";
      const status = pending ? prior.status : "RECONCILED";
      const amount = pendingReport?.difference ?? prior.quantity;
      const estimatedValue = pendingReport && e ? money(quantity(amount, e.line.unit!), e.line.unitValue === null ? null : unitValue(e.line.unitValue.toString())) : prior.estimatedValue;
      await repo.set("discrepancies", prior._id, { condition, status, quantity: amount, estimatedValue, updatedAt: now() });
      if (condition !== prior.condition || status !== prior.status || amount !== prior.quantity) await repo.insert("discrepancy_events", { _id: randomUUID(), challanId: challan._id, discrepancyId: prior._id, status, note: pending ? "Counting is pending; investigation history retained." : "Recorded evidence now reconciles.", evidence: { condition, quantity: amount, estimatedValue }, actorKind: actor.kind, actorId: actorId(actor), recordedAt: now() });
    }
    for (const e of evidence.effective) {
      const candidates = [
        ...(e.acknowledgement && quantity(e.acknowledgement.quantity, e.line.unit!) === quantity(e.position.dispatched, e.line.unit!) ? [{ action: "ACK_FIRST_MUTUAL_MATCH", id: e.line._id, quantity: e.position.dispatched }] : []),
        ...e.position.returnStates.filter(r => r.status === "MATCHED" && !e.position.conflicts.some(conflict =>
          conflict.fingerprint.endsWith(`:${r.reportId}`) || ["OVER_RETURN_CLAIM", "AGGREGATE_INCONSISTENCY"].includes(conflict.family)
        )).map(r => ({ action: "RETURN_FIRST_MUTUAL_MATCH", id: r.reportId, quantity: r.reported })),
      ];
      for (const match of candidates) if (!await repo.one("audit_events", { challanId: challan._id, action: match.action, targetId: match.id })) {
        await repo.insert("audit_events", { _id: randomUUID(), challanId: challan._id, actorKind: actor.kind, actorId: actorId(actor), action: match.action, targetType: "reconciliation_subject", targetId: match.id, metadata: { lineId: e.line._id, quantity: match.quantity, unit: e.line.unit, independent: true }, recordedAt: now() });
      }
    }
    return { ...evidence, challan };
  }
  async issueGrant(actor: Actor, operation: string, challanId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.grantInput.parse(input);
    const raw = randomBytes(32).toString("base64url");
    return this.execute(actor, `issue-grant:${challanId}`, operation, fields, async repo => {
      const expiresAt = fields.expiresAt ? new Date(fields.expiresAt) : new Date(Date.now() + WORKSHOP_MAX_LINK_SECONDS * 1000);
      guard(expiresAt > now() && expiresAt.getTime() <= Date.now() + WORKSHOP_MAX_LINK_SECONDS * 1000 + 1000, "VALIDATION_FAILED", "Link expiry must be within the next 30 days.", 422);
      if (fields.replaceGrantId) {
        const old = await repo.one("workshop_access_grants", { _id: fields.replaceGrantId, challanId });
        guard(old, "RECORD_UNAVAILABLE", "Access link unavailable.", 404);
        await repo.set("workshop_access_grants", old._id, { revokedAt: now() });
      }
      const c = await this.lock(repo, actor, challanId, fields.expectedRevision);
      const grantId = randomUUID();
      await repo.insert("workshop_access_grants", { _id: grantId, challanId, workshopId: c.workshopId!, tokenDigestSha256: digest(raw), allowedOps: ["READ", "ACKNOWLEDGE", "REPORT_RETURN"], expiresAt, revokedAt: null, createdAt: now(), createdByUserId: actor.userId, lock: 0 });
      await this.audit(repo, actor, fields.replaceGrantId ? "WORKSHOP_LINK_REPLACED" : "WORKSHOP_LINK_ISSUED", grantId, challanId);
      return { grantId, expiresAt: expiresAt.toISOString(), revision: String(c.revision), shareUrl: `${getApplicationOrigin()}/w/access#token=${raw}` };
    });
  }
  async revokeGrant(actor: Actor, operation: string, challanId: string, grantId: string, input: unknown) {
    this.assertManufacturer(actor); const fields = v.commandRevision.parse(input);
    return this.execute(actor, `revoke-grant:${grantId}`, operation, fields, async repo => {
      guard(await repo.one("workshop_access_grants", { _id: grantId, challanId }), "RECORD_UNAVAILABLE", "Access link unavailable.", 404);
      // Grant is touched before the parent, matching workshop submit lock order.
      await repo.set("workshop_access_grants", grantId, { revokedAt: now() });
      const c = await this.lock(repo, actor, challanId, fields.expectedRevision, ["ACTIVE", "CLOSED"]);
      await this.audit(repo, actor, "WORKSHOP_LINK_REVOKED", grantId, challanId);
      return { grantId, revision: String(c.revision), revoked: true };
    });
  }
}
type vtypeEdit = ReturnType<typeof v.editDraftInput.parse>;
