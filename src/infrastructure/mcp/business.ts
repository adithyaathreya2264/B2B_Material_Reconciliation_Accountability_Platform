import { z } from "zod";
import type { MaterialPlatform } from "@/modules/platform/operations";
import type { Actor } from "@/modules/platform/model";
import { businessToday, draftFields, id } from "@/modules/platform/validation";
import { challanDetail, discrepancyRows, outstanding, workshopSummaries } from "@/modules/platform/queries";
import { AppError } from "@/modules/platform/errors";
import { databasePagination, errorResponse, response } from "../http/api";
import { getApplicationOrigin } from "../config";
import { consumeLimit } from "../db/repositories/platform";

const paging = { limit: z.number().int().min(1).max(100).default(25), cursor: z.string().max(2000).optional() };
export const businessToolSchemas = {
  list_workshops: z.object({ ...paging, status: z.enum(["ACTIVE", "INACTIVE"]).optional() }).strict(),
  create_challan_draft: z.object({ ...draftFields, operationId: id }).strict(),
  get_challan_details: z.object({ challanId: id }).strict(),
  list_outstanding_materials: z.object({ ...paging, workshopId: id.optional() }).strict(),
  list_discrepancies: z.object({ ...paging, workshopId: id.optional(), challanId: id.optional(), status: z.enum(["OPEN", "UNDER_REVIEW", "EXPLAINED", "RECONCILED", "REOPENED"]).optional(), type: z.enum(["ACK_MISMATCH", "RETURN_MISMATCH", "UNMATCHED_RECEIPT", "OVER_RETURN_CLAIM", "UNIT_MISMATCH", "CONFLICTING_TRANSACTION", "AGGREGATE_INCONSISTENCY"]).optional() }).strict(),
  list_upcoming_deadlines: z.object({ ...paging, workshopId: id.optional(), type: z.enum(["STATUTORY", "OPERATIONAL"]).optional(), status: z.enum(["ON_TRACK", "APPROACHING", "ATTENTION", "URGENT", "OVERDUE", "REQUIRES_REVIEW", "NOT_APPLICABLE", "FULFILLED"]).optional() }).strict(),
};
export type BusinessTool = keyof typeof businessToolSchemas;
export async function executeBusinessTool(service: MaterialPlatform, actor: Extract<Actor, { kind: "MCP" }>, name: BusinessTool, input: unknown) {
  try {
    const fields = businessToolSchemas[name].parse(input);
    if (!await consumeLimit(service.db, `mcp:${actor.grantId}:${name}`, name === "create_challan_draft" ? 20 : 60, 60)) throw new AppError("RATE_LIMITED", "Too many tool requests. Retry shortly with the same operation ID.", 429);
    let result: Response;
    if (name === "create_challan_draft") {
      const { operationId, ...draft } = businessToolSchemas.create_challan_draft.parse(fields);
      result = response({ ...await service.saveDraft(actor, operationId, draft), humanActionRequired: "Open the draft, verify its fields and confirm dispatch in the web application." }, 201);
    } else result = await service.read(actor, async repo => {
      if (name === "get_challan_details") {
        const { challanId } = businessToolSchemas.get_challan_details.parse(fields), detail = await challanDetail(repo, challanId);
        return response({ challanId: detail.challanId, reference: detail.reference, workshopName: detail.workshopName, workshopId: detail.workshopId, lifecycle: detail.lifecycle, revision: detail.revision, provenance: detail.provenance, dispatchDate: detail.dispatchDate, expectedReturnDate: detail.expectedReturnDate, currency: detail.currency, appUrl: detail.appUrl, deadlines: detail.deadlines, lines: detail.lines.map(l => ({ lineId: l.lineId, materialName: l.materialName, unit: l.unit, category: l.category, quantity: l.quantity, unitMaterialValue: l.unitMaterialValue, position: l.position })), interpretation: "Physical confirmed balances and independent workshop statements remain separate. Missing acknowledgement or inconsistent workshop position is unknown." });
      }
      const request = new Request(`${getApplicationOrigin()}/mcp/${name}`);
      const url = new URL(request.url);
      for (const [key, value] of Object.entries(fields)) if (value !== undefined) url.searchParams.set(key, String(value));
      const plan = databasePagination(new Request(url), actor.orgId);
      if (name === "list_workshops") {
        const f = businessToolSchemas.list_workshops.parse(fields);
        return plan.finish((await workshopSummaries(repo, { status: f.status, after: plan.after, limit: plan.limit + 1 })).map(w => ({ workshopId: w._id, name: w.name, processingType: w.processingType, status: w.status, activeChallanCount: w.activeChallanCount, openDiscrepancyCount: w.openDiscrepancyCount, knownOutstandingValue: w.knownOutstandingValue, unvaluedLineCount: w.unvaluedLineCount, currency: w.currency, appUrl: `${getApplicationOrigin()}/workshops/${w._id}` })), w => w.workshopId);
      }
      if (name === "list_outstanding_materials") { const f = businessToolSchemas.list_outstanding_materials.parse(fields); return plan.finish(await outstanding(repo, { workshopId: f.workshopId, after: plan.after, limit: plan.limit + 1 }), row => row.lineId); }
      if (name === "list_discrepancies") {
        const f = businessToolSchemas.list_discrepancies.parse(fields);
        const rows = await discrepancyRows(repo, await repo.page("discrepancies", { ...(f.workshopId ? { workshopId: f.workshopId } : {}), ...(f.challanId ? { challanId: f.challanId } : {}), ...(f.status ? { status: f.status } : {}), ...(f.type ? { family: f.type } : {}) }, plan.after, plan.limit + 1));
        return plan.finish(rows.map(d => ({ discrepancyId: d._id, challanId: d.challanId, lineId: d.lineId, workshopId: d.workshopId, workshopName: d.workshopName, materialName: d.materialName, type: d.family, status: d.status, condition: d.condition, quantity: d.quantity, unit: d.unit, estimatedValue: d.estimatedValue, createdAt: d.createdAt, updatedAt: d.updatedAt, appUrl: d.appUrl, related: d.related })), d => d.discrepancyId);
      }
      const f = businessToolSchemas.list_upcoming_deadlines.parse(fields);
      return plan.finish(await repo.reporting.deadlines(businessToday(), { ...f, after: plan.after }, plan.limit + 1), row => row.key);
    });
    const structuredContent = await result.json();
    const text = JSON.stringify(structuredContent);
    if (Buffer.byteLength(text) > 262144) throw new AppError("RESULT_TOO_LARGE", "Narrow the query or open the record in the web application.", 422);
    return { isError: false, structuredContent, content: [{ type: "text" as const, text }] };
  } catch (error) {
    const payload = await errorResponse(error).json();
    return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(payload) }] };
  }
}
