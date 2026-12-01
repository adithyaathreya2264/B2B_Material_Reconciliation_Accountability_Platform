import { z } from "zod";
import { id } from "@/modules/platform/validation";
import { AppError } from "@/modules/platform/errors";
const schema = z.object({ limit: z.string().optional(), cursor: z.string().max(2000).optional(), workshopId: id.optional(), challanId: id.optional(), status: z.string().max(40).optional(), lifecycle: z.enum(["DRAFT", "ACTIVE", "CLOSED", "CANCELLED"]).optional(), type: z.string().max(50).optional() }).strict();
const families = ["ACK_MISMATCH", "RETURN_MISMATCH", "UNMATCHED_RECEIPT", "OVER_RETURN_CLAIM", "UNIT_MISMATCH", "CONFLICTING_TRANSACTION", "AGGREGATE_INCONSISTENCY"];
export function listFilters(request: Request, route: string) {
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some(k => params.getAll(k).length !== 1)) throw new AppError("INVALID_REQUEST", "Duplicate query parameters are not allowed.", 400);
  const result = schema.safeParse(Object.fromEntries(params));
  if (!result.success) throw new AppError("INVALID_REQUEST", "Invalid list query.", 400);
  const f = result.data;
  const scope = route === "workshops" ? ["status"] : route === "challans" ? ["lifecycle", "workshopId"] : route === "discrepancies" ? ["status", "type", "workshopId", "challanId"] : route === "outstanding-materials" ? ["workshopId"] : route === "pending-actions" ? ["type", "workshopId"] : route === "deadlines" ? ["status", "type", "workshopId"] : [];
  if (Object.keys(f).some(k => !["limit", "cursor", ...scope].includes(k))) throw new AppError("INVALID_REQUEST", "This filter is not supported for the requested list.", 400);
  const statuses = route === "workshops" ? ["ACTIVE", "INACTIVE"] : route === "discrepancies" ? ["OPEN", "UNDER_REVIEW", "EXPLAINED", "RECONCILED", "REOPENED"] : route === "deadlines" ? ["ON_TRACK", "APPROACHING", "ATTENTION", "URGENT", "DUE_TODAY", "OVERDUE", "REQUIRES_REVIEW", "NOT_APPLICABLE", "FULFILLED"] : [];
  if (f.status && !statuses.includes(f.status) || f.type && !(route === "deadlines" ? ["STATUTORY", "OPERATIONAL"] : route === "pending-actions" ? ["ACKNOWLEDGEMENT", "RETURN_RECEIPT", "UNMATCHED_RECEIPT"] : families).includes(f.type)) throw new AppError("INVALID_REQUEST", "Unknown status or type filter.", 400);
  return f;
}
