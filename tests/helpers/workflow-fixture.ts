import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { MaterialPlatform } from "../../src/modules/platform/operations";
import { POOL_OPTIONS, verifyRuntimeRole } from "../../src/infrastructure/db/pool";
import { inspectSchema } from "../../src/infrastructure/db/repositories/schema";
import { identityLookup } from "../../src/infrastructure/db/repositories/platform";
import { cleanupFixtureTenants } from "./fixture-cleanup";
import { challanDetail } from "../../src/modules/platform/queries";
import type { Actor } from "../../src/modules/platform/model";
export type Owner = Extract<Actor, { kind: "MANUFACTURER" }>;
export class WorkflowFixture {
  readonly runId = randomUUID();
  readonly orgIds = new Set<string>(); readonly userIds = new Set<string>();
  readonly issuer = "https://workflow.example.test";
  readonly identities = new Map<string, { subject: string; issuer: string }>();
  client!: MongoClient; service!: MaterialPlatform;
  initializationMs = 0;
  async open(monitorCommands = false, maxPoolSize = POOL_OPTIONS.maxPoolSize) {
    const started = performance.now();
    if (!Number.isInteger(maxPoolSize) || maxPoolSize! < 1 || maxPoolSize! > 10) throw new Error("Invalid bounded fixture pool.");
    this.client = await new MongoClient(process.env.TEST_RUNTIME_MONGODB_URI!, { ...POOL_OPTIONS, monitorCommands, maxPoolSize }).connect();
    await verifyRuntimeRole(this.client, process.env.TEST_DB_NAME!);
    const db = this.client.db(process.env.TEST_DB_NAME);
    if ((await inspectSchema(db)).length) throw new Error("Install the expected schema before running workflow tests.");
    this.service = new MaterialPlatform(db, this.client);
    this.initializationMs = performance.now() - started;
  }
  async owner(label = "owner"): Promise<Owner> {
    const subject = `workflow:${this.runId}:${label}:${randomUUID()}`;
    const org = await this.service.onboard(this.issuer, subject, { name: "Synthetic workflow fixture", ownerName: "Synthetic owner" });
    this.orgIds.add(org.orgId);
    const session = this.client.startSession();
    try {
      const m = (await identityLookup(this.service.db, this.issuer, subject, session))!;
      this.userIds.add(m.userId);
      this.identities.set(m.userId, { subject, issuer: this.issuer });
      return { kind: "MANUFACTURER", userId: m.userId, membershipId: m._id, orgId: m.orgId };
    } finally { await session.endSession(); }
  }
  detail(owner: Owner, id: string) { return this.service.read(owner, r => challanDetail(r, id)); }
  async active(owner: Owner, quantity = "500", unit: "PCS" | "KG" = "PCS", multi = false) {
    const workshop = await this.service.saveWorkshop(owner, randomUUID(), { name: "Synthetic workshop", processingType: "Plating", notes: "Private workshop note" });
    const draft = await this.service.saveDraft(owner, randomUUID(), { reference: `FLOW-${randomUUID()}`, workshopId: workshop.workshopId, challanDate: "2026-11-01", dispatchDate: "2026-11-01", dispatchSource: "PRINCIPAL_PREMISES", notes: "Private challan note", lines: [
      { materialName: "Steel brackets", quantity, unit, category: "INPUT", unitMaterialValue: "150", notes: "Private line note" },
      ...(multi ? [{ materialName: "Other material", quantity: "80", unit: "KG", category: "UNCLASSIFIED" }] : []),
    ] });
    const id = draft.challanId as string;
    await this.service.confirm(owner, randomUUID(), id, { expectedRevision: "1" });
    const c = await this.detail(owner, id);
    const grant = await this.service.issueGrant(owner, randomUUID(), id, { expectedRevision: c.revision });
    const actor: Extract<Actor, { kind: "WORKSHOP" }> = { kind: "WORKSHOP", orgId: owner.orgId, grantId: grant.grantId as string, challanId: id, workshopId: c.workshopId! };
    return { id, actor, lineId: c.lines[0].lineId, lines: c.lines, token: new URL(grant.shareUrl as string).hash.slice(7) };
  }
  async close() {
    try {
      await cleanupFixtureTenants(process.env.TEST_CLEANUP_MONGODB_URI!, process.env.TEST_DB_NAME!, this.orgIds, this.userIds, this.issuer, `workflow:${this.runId}:`);
    } finally { await this.client?.close(); }
  }
}
