import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { WorkflowFixture } from "./helpers/workflow-fixture";
import type { Actor } from "../src/modules/platform/model";
import { digest } from "../src/modules/platform/service";
import { businessToolSchemas, executeBusinessTool, type BusinessTool } from "../src/infrastructure/mcp/business";
describe.skipIf(!process.env.TEST_RUNTIME_MONGODB_URI)("shared MCP business commands on isolated Atlas fixtures", () => {
  const f = new WorkflowFixture(); beforeAll(() => f.open()); afterAll(() => f.close());
  async function connection(capabilities: ("mcp:read" | "mcp:draft")[] = ["mcp:read", "mcp:draft"]) {
    const owner = await f.owner("mcp"), identity = f.identities.get(owner.userId)!, grantId = randomUUID(), generation = randomUUID(), resource = "http://localhost:3000/mcp";
    const actor: Extract<Actor, { kind: "MCP" }> = { ...owner, kind: "MCP", grantId, issuer: identity.issuer, subject: identity.subject, resource, clientId: "synthetic-verified-client", authorizationGeneration: generation };
    await f.service.execute(owner, "fixture-mcp-grant", randomUUID(), {}, async repo => { await repo.insert("mcp_grants", { _id: grantId, userId: owner.userId, membershipId: owner.membershipId, grantKey: digest(generation), status: "ACTIVE", issuer: actor.issuer, subject: actor.subject, resource, clientId: actor.clientId, authorizationGeneration: generation, capabilities, expiresAt: new Date(Date.now() + 3600000), lock: 0, createdAt: new Date(), updatedAt: new Date() }); return {}; });
    return { owner, actor };
  }
  async function call(actor: Extract<Actor, { kind: "MCP" }>, tool: BusinessTool, input: unknown) {
    const result = await executeBusinessTool(f.service, actor, tool, input);
    return { failed: result.isError, ...JSON.parse(result.content[0].text) };
  }
  it("implements the six strict tools, persistent idempotent MCP drafts and allowlisted reads", async () => {
    const { owner, actor } = await connection();
    const workshop = await f.service.saveWorkshop(owner, randomUUID(), { name: "MCP fixture workshop", processingType: "Plating", notes: "PRIVATE_NOTE_DO_NOT_EXPOSE" });
    const list = await call(actor, "list_workshops", {}); expect(list).toMatchObject({ failed: false, data: [{ workshopId: workshop.workshopId }] }); expect(JSON.stringify(list)).not.toContain("PRIVATE_NOTE_DO_NOT_EXPOSE");
    const input = { operationId: randomUUID(), reference: "MCP-SYNTHETIC", workshopId: workshop.workshopId, challanDate: "2026-11-01", dispatchDate: "2026-11-01", dispatchSource: "PRINCIPAL_PREMISES", notes: "PRIVATE_NOTE_DO_NOT_EXPOSE", lines: [{ materialName: "Fixture brackets", quantity: "10", unit: "PCS", category: "INPUT", unitMaterialValue: "2" }] };
    const draft = await call(actor, "create_challan_draft", input); expect(draft).toMatchObject({ failed: false, data: { lifecycle: "DRAFT", reviewRequired: true } });
    expect((await call(actor, "create_challan_draft", input)).data).toMatchObject({ challanId: draft.data.challanId, replayed: true });
    expect((await call(actor, "create_challan_draft", { ...input, reference: "CHANGED" })).error.code).toBe("IDEMPOTENCY_CONFLICT");
    const read = await call(actor, "get_challan_details", { challanId: draft.data.challanId }); expect(read.data).toMatchObject({ provenance: "MCP_DRAFT", lifecycle: "DRAFT" }); expect(JSON.stringify(read)).not.toContain("PRIVATE_NOTE_DO_NOT_EXPOSE");
    await expect(f.service.confirm(actor, randomUUID(), draft.data.challanId, { expectedRevision: "1" })).rejects.toThrow("Manufacturer access");
    await f.service.confirm(owner, randomUUID(), draft.data.challanId, { expectedRevision: "1" });
    expect((await call(actor, "list_outstanding_materials", {})).data).toMatchObject([{ outstanding: "10", unit: "PCS" }]);
    expect((await call(actor, "list_discrepancies", {})).data).toEqual([]);
    expect((await call(actor, "list_upcoming_deadlines", {})).data).toMatchObject([{ dueDate: "2027-11-01" }]);
    for (const schema of Object.values(businessToolSchemas)) expect(schema.safeParse({ orgId: owner.orgId }).success).toBe(false);
  });
  it("revalidates identity/resource/generation/capability and inactive membership", async () => {
    const { owner, actor } = await connection(["mcp:read"]);
    expect((await call(actor, "create_challan_draft", { operationId: randomUUID() })).error.code).toBe("ACCESS_DENIED");
    for (const change of [{ resource: "https://wrong-resource.example/mcp" }, { subject: "other-subject" }, { authorizationGeneration: randomUUID() }, { clientId: "other-client" }]) expect((await call({ ...actor, ...change }, "list_workshops", {})).error.code).toBe("ACCESS_DENIED");
    const foreign = await f.owner("other-org"); expect((await call({ ...actor, orgId: foreign.orgId }, "list_workshops", {})).error.code).toBe("ACCESS_DENIED");
    await f.service.execute(owner, "fixture-disable-membership", randomUUID(), {}, async repo => { await repo.set("memberships", owner.membershipId, { status: "INACTIVE" }); return {}; });
    expect((await call(actor, "list_workshops", {})).error.code).toBe("ACCESS_DENIED");
  });
  it("serializes disconnect against submissions and rejects successful replay after revocation", async () => {
    const { owner, actor } = await connection(), input = { operationId: randomUUID(), reference: "FIRST" };
    expect((await call(actor, "create_challan_draft", input)).failed).toBe(false);
    await Promise.allSettled([f.service.revokeMcp(owner, randomUUID()), call(actor, "create_challan_draft", { operationId: randomUUID(), reference: "RACING" })]);
    expect((await call(actor, "create_challan_draft", input)).error.code).toBe("ACCESS_DENIED");
    expect((await call(actor, "list_workshops", {})).error.code).toBe("ACCESS_DENIED");
  });
});
