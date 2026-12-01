import { z } from "zod";
import { signPortalSession } from "@/infrastructure/workshop-session";
import type { MaterialPlatform } from "@/modules/platform/operations";
import type { Actor } from "@/modules/platform/model";
import { grantLookup, consumeLimit } from "@/infrastructure/db/repositories/platform";
import { body, response, errorResponse, paginated, operationId, databasePagination } from "@/infrastructure/http/api";
import { requireState as guard, AppError } from "@/modules/platform/errors";
import { digest } from "@/modules/platform/service";
import { challanDetail, challanRegister, portalDetail, outstanding, workshopSummaries, discrepancyRows, discrepancyDetail, dashboardSummary, aggregateValuation } from "@/modules/platform/queries";
import * as v from "@/modules/platform/validation";
import { listFilters } from "@/infrastructure/http/list-filters";
import { observeRequest } from "./observability";
import { sourceLimitKey } from "./source-limit";
import { approveMcpConnection, mcpConnectionView } from "@/modules/platform/mcp-connections";
type Context = { params: Promise<{ path: string[] }> };
export type MaterialApiDependencies = {
  platform(): Promise<MaterialPlatform>;
  identity(request: Request): Promise<{ subject: string; issuer: string }>;
  manufacturer(optional: boolean, request: Request): Promise<Extract<Actor, { kind: "MANUFACTURER" }> | null>;
  workshopActor(grantId: string, request: Request): Promise<Extract<Actor, { kind: "WORKSHOP" }>>;
  setPortalCookie(grantId: string, session: { value: string; maxAge: number }, secure: boolean): Promise<void>;
};
export function createMaterialApi(deps: MaterialApiDependencies) {
const { platform, identity, manufacturer, workshopActor } = deps;
return async function handler(request: Request, context: Context) { return observeRequest(request, async () => {
  try {
    const path = (await context.params).path;
    const key = path.join("/");
    const method = request.method;
    const input = method === "GET" ? null : await body(request);
    if (key === "workshop-portal/exchange" && method === "POST") {
      const service = await platform();
      guard(await consumeLimit(service.db, `portal-exchange-source:${sourceLimitKey(request)}`, 30, 60), "RATE_LIMITED", "Too many link attempts from this source. Try again shortly.", 429);
      const token = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict().parse(input).token;
      guard(await consumeLimit(service.db, "portal-exchange-global", 120, 60), "RATE_LIMITED", "Too many link attempts. Try again shortly.", 429);
      const grant = await grantLookup(service.db, digest(token));
      guard(grant, "ACCESS_EXPIRED", "This link is unavailable. Request a new link from the manufacturer.", 401);
      const session = signPortalSession(grant);
      await deps.setPortalCookie(grant._id, session, process.env.NEXT_PUBLIC_APP_URL?.startsWith("https:") ?? false);
      return response({ grantId: grant._id, challanId: grant.challanId, portalUrl: `/w/${grant._id}` });
    }
    if (path[0] === "workshop-portal") {
      const actor = await workshopActor(v.id.parse(path[1]), request);
      const service = await platform();
      guard(await consumeLimit(service.db, `portal:${actor.grantId}:${method}`, method === "GET" ? 120 : 30, 60), "RATE_LIMITED", "Too many requests. Try again shortly.", 429);
      if (method === "GET") {
        const safe = await service.read(actor, async repo => portalDetail(await challanDetail(repo, actor.challanId), (await repo.one("workshop_access_grants", { _id: actor.grantId }))!.allowedOps));
        if (path[2] === "challan" && path.length === 3) return response(safe);
        if (path[2] === "submissions" && path.length === 4) {
          const submission = safe.submissions.filter(s => s.submissionId === v.id.parse(path[3]));
          guard(submission.length, "RECORD_UNAVAILABLE", "Submission unavailable.", 404);
          return response({ submission, revision: safe.revision, lines: safe.lines });
        }
      }
      const operation = operationId(request);
      if (method === "POST" && path.length === 3 && path[2] === "acknowledgements") return response(await service.acknowledge(actor, operation, input), 201);
      if (method === "POST" && path.length === 5 && path[2] === "acknowledgements" && path[4] === "corrections") return response(await service.acknowledgementCorrection(actor, operation, v.id.parse(path[3]), input));
      if (method === "POST" && path.length === 3 && path[2] === "return-reports") return response(await service.returnReport(actor, operation, input), 201);
      if (method === "POST" && path.length === 5 && path[2] === "report-lines" && path[4] === "revisions") return response(await service.returnRevision(actor, operation, v.id.parse(path[3]), input));
      throw new AppError("RECORD_UNAVAILABLE", "Route unavailable.", 404);
    }
    const who = await identity(request);
    const service = await platform();
    if (key === "organizations" && method === "POST") {
      const operation = operationId(request);
      guard(await consumeLimit(service.db, `onboard:${digest(who.subject)}`, 10, 60), "RATE_LIMITED", "Try again shortly.", 429);
      return response(await service.onboard(who.issuer, who.subject, input, operation), 201);
    }
    const actor = await manufacturer(key === "me", request);
    if (key === "me" && method === "GET") return response({ onboarded: Boolean(actor), organization: actor ? await service.read(actor, r => r.one("organizations", { _id: actor.orgId })) : null });
    guard(actor, "ONBOARDING_REQUIRED", "Create your organization first.", 403);
    guard(await consumeLimit(service.db, `manufacturer:${actor.userId}:${method}`, method === "GET" ? 180 : 60, 60), "RATE_LIMITED", "Too many requests. Try again shortly.", 429);
    if (method === "GET") {
      const filters = listFilters(request, key);
      const page = <T,>(rows: T[], key: (row: T) => string) => paginated(rows, request, actor.orgId, key);
      return await service.read(actor, async repo => {
        if (key === "workshops") { const plan = databasePagination(request, actor.orgId); return plan.finish(await workshopSummaries(repo, { status: filters.status as "ACTIVE" | "INACTIVE" | undefined, after: plan.after, limit: plan.limit + 1 }), w => w._id); }
        if (path[0] === "workshops" && path.length === 2) {
          const workshop = await repo.one("workshops", { _id: v.id.parse(path[1]) }); guard(workshop, "RECORD_UNAVAILABLE", "Workshop unavailable.", 404);
          const positions = await outstanding(repo, { workshopId: workshop._id });
          return response({ ...workshop, revision: String(workshop.revision), ...aggregateValuation(await repo.reporting.totals([workshop._id])), challans: (await repo.page("challans", { workshopId: workshop._id })).map(c => ({ ...c, revision: String(c.revision) })), outstanding: positions, discrepancies: await repo.page("discrepancies", { workshopId: workshop._id }), relatedLists: { limit: 100, continuation: { challans: `/api/v1/challans?workshopId=${workshop._id}`, outstanding: `/api/v1/outstanding-materials?workshopId=${workshop._id}`, discrepancies: `/api/v1/discrepancies?workshopId=${workshop._id}` } } });
        }
        if (key === "challans") {
          const plan = databasePagination(request, actor.orgId);
          return plan.finish(await challanRegister(repo, { filter: { ...(filters.lifecycle ? { lifecycle: filters.lifecycle } : {}), ...(filters.workshopId ? { workshopId: filters.workshopId } : {}) }, after: plan.after, limit: plan.limit + 1 }), c => c._id);
        }
        if (path[0] === "challans" && path.length >= 2) {
          if (path.length === 3 && path[2] === "timeline") {
            const challanId = v.id.parse(path[1]); guard(await repo.one("challans", { _id: challanId }), "RECORD_UNAVAILABLE", "Challan unavailable.", 404);
            const plan = databasePagination(request, actor.orgId);
            return plan.finish(await repo.historyPage("audit_events", challanId, plan.after, plan.limit + 1), e => `${e.recordedAt.toISOString()}:${e._id}`);
          }
          const detail = await challanDetail(repo, v.id.parse(path[1]));
          if (path.length === 2) return response(detail);
          if (path.length === 3 && path[2] === "timeline") return page(detail.timeline, e => `${e.recordedAt.toISOString()}:${e._id}`);
          if (path.length === 3 && path[2] === "access-links") return page(detail.grants, g => g.grantId);
          if (path.length === 3 && path[2] === "return-reports") return page(detail.lines.flatMap(l => l.reports ?? []), r => r.id);
          if (path.length === 3 && path[2] === "receipts") return page(detail.lines.flatMap(l => l.receipts ?? []), r => r.id);
        }
        if (key === "outstanding-materials") { const plan = databasePagination(request, actor.orgId); return plan.finish(await outstanding(repo, { workshopId: filters.workshopId, after: plan.after, limit: plan.limit + 1 }), r => r.lineId); }
        if (key === "pending-actions") { const plan = databasePagination(request, actor.orgId); return plan.finish(await outstanding(repo, { workshopId: filters.workshopId, queueOnly: true, queueType: filters.type, after: plan.after, limit: plan.limit + 1 }), r => r.lineId); }
        if (key === "discrepancies") {
          const plan = databasePagination(request, actor.orgId);
          return plan.finish(await discrepancyRows(repo, await repo.page("discrepancies", { ...(filters.status ? { status: filters.status as "OPEN" } : {}), ...(filters.workshopId ? { workshopId: filters.workshopId } : {}), ...(filters.challanId ? { challanId: filters.challanId } : {}), ...(filters.type ? { family: filters.type } : {}) }, plan.after, plan.limit + 1)), d => d._id);
        }
        if (path[0] === "discrepancies" && path.length === 2) {
          const d = await repo.one("discrepancies", { _id: v.id.parse(path[1]) }); guard(d, "RECORD_UNAVAILABLE", "Discrepancy unavailable.", 404);
          return response(await discrepancyDetail(repo, d));
        }
        if (key === "deadlines") {
          const plan = databasePagination(request, actor.orgId);
          return plan.finish(await repo.reporting.deadlines(v.businessToday(), { workshopId: filters.workshopId, type: filters.type, status: filters.status, after: plan.after }, plan.limit + 1), r => r.key);
        }
        if (key === "dashboard") {
          return response({ ...await dashboardSummary(repo), queue: await outstanding(repo, { queueOnly: true, limit: 25 }), outstanding: await outstanding(repo, { limit: 25 }), workshops: await workshopSummaries(repo, { limit: 10 }), challans: await challanRegister(repo, { limit: 10 }), discrepancies: await discrepancyRows(repo, await repo.page("discrepancies", {}, "", 25)), previews: { limit: 25, fullLists: ["/api/v1/challans", "/api/v1/outstanding-materials", "/api/v1/discrepancies", "/api/v1/deadlines"] } });
        }
        if (key === "integrations/mcp") {
          const grants = await repo.find("mcp_grants", { userId: actor.userId });
          const active = grants.filter(g => g.status === "ACTIVE" && g.expiresAt > new Date());
          return response({ connected: active.length > 0, status: active.length ? "CONNECTED" : "DISCONNECTED", resourceUrl: process.env.MCP_RESOURCE_URL, businessToolsEnabled: active.length > 0, authorizationMode: "EXPLICIT_CREDENTIAL_APPROVAL", providerGenerationVerification: "NOT_USED", connections: grants.map(mcpConnectionView) });
        }
        throw new AppError("RECORD_UNAVAILABLE", "Route unavailable.", 404);
      });
    }
    const operation = operationId(request);
    if (key === "integrations/mcp/approve" && method === "POST") { const fields = z.object({ connectionId: v.id }).strict().parse(input); return response(await approveMcpConnection(service, actor, operation, fields.connectionId)); }
    if (key === "integrations/mcp/revoke" && method === "POST") { z.object({}).strict().parse(input); return response(await service.revokeMcp(actor, operation)); }
    if (key === "organizations/current" && method === "PATCH") {
      const profile = v.profile.parse(input);
      return response(await service.execute(actor, "organization-update", operation, profile, async repo => {
        await repo.set("organizations", actor.orgId, { ...profile, updatedAt: new Date() });
        await service.audit(repo, actor, "ORGANIZATION_UPDATED", actor.orgId);
        return { orgId: actor.orgId };
      }));
    }
    if (key === "workshops" && method === "POST") return response(await service.saveWorkshop(actor, operation, input), 201);
    if (path[0] === "workshops" && path.length === 2 && method === "PATCH") return response(await service.saveWorkshop(actor, operation, input, v.id.parse(path[1])));
    if (path[0] === "workshops" && path.length === 3 && path[2] === "status" && method === "POST") return response(await service.workshopStatus(actor, operation, v.id.parse(path[1]), z.object({ status: z.enum(["ACTIVE", "INACTIVE"]) }).strict().parse(input).status));
    if (key === "challans" && method === "POST") return response(await service.saveDraft(actor, operation, input), 201);
    if (path[0] === "challans" && path.length >= 2) {
      const cid = v.id.parse(path[1]);
      if (path.length === 2 && method === "PATCH") return response(await service.saveDraft(actor, operation, input, cid));
      if (method === "POST") {
        if (path.length === 3 && path[2] === "confirm") return response(await service.confirm(actor, operation, cid, input));
        if (path.length === 3 && ["cancel", "close", "reopen"].includes(path[2])) return response(await service.lifecycle(actor, operation, cid, path[2] as "cancel" | "close" | "reopen", input));
        if (path.length === 3 && path[2] === "access-links") return response(await service.issueGrant(actor, operation, cid, input), 201);
        if (path.length === 5 && path[2] === "access-links" && path[4] === "revoke") return response(await service.revokeGrant(actor, operation, cid, v.id.parse(path[3]), input));
        if (path.length === 3 && path[2] === "receipts") return response(await service.receipt(actor, operation, cid, input), 201);
        if (path.length === 5 && path[2] === "receipts" && path[4] === "corrections") return response(await service.correctReceipt(actor, operation, cid, v.id.parse(path[3]), input));
        if (path.length === 5 && path[2] === "receipts" && path[4] === "allocations") return response(await service.allocate(actor, operation, cid, v.id.parse(path[3]), input));
        if (path.length === 5 && path[2] === "report-lines" && path[4] === "inspections") return response(await service.inspect(actor, operation, cid, v.id.parse(path[3]), input));
        if (path.length === 5 && path[2] === "lines" && path[4] === "dispatch-corrections") return response(await service.correctDispatch(actor, operation, cid, v.id.parse(path[3]), input));
        if (path.length === 5 && path[2] === "lines" && path[4] === "metadata-corrections") return response(await service.metadata(actor, operation, cid, v.id.parse(path[3]), input));
      }
    }
    if (path[0] === "discrepancies" && path.length === 3 && path[2] === "actions" && method === "POST") return response(await service.investigate(actor, operation, v.id.parse(path[1]), input));
    throw new AppError("RECORD_UNAVAILABLE", "Route unavailable.", 404);
  } catch (error) { return errorResponse(error); }
});
}
}

