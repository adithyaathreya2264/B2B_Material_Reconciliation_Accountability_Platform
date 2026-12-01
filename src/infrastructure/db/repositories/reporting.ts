import { Decimal128, type ClientSession, type Db } from "mongodb";
import type { Position, Challan, MaterialLine, Workshop } from "@/modules/platform/model";
import { entityId } from "./guards";
import { tenantContext } from "./tenant";
import type { Document } from "mongodb";

function deadlinePipeline(orgId: string, evaluationDate: string, filters: { workshopId?: string; type?: string; status?: string; after?: string }) : Document[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(evaluationDate)) throw new Error("Invalid evaluation date.");
  if (filters.workshopId) entityId.parse(filters.workshopId);
  if (filters.after && !/^[a-f0-9-]{36}:(STATUTORY|OPERATIONAL)$/.test(filters.after)) throw new Error("Invalid deadline cursor.");
  return [
    { $match: { orgId, lifecycle: { $in: ["ACTIVE", "CLOSED"] }, current: { $exists: true }, ...(filters.workshopId ? { workshopId: filters.workshopId } : {}), ...(filters.after ? { _id: { $gte: filters.after.split(":")[0] } } : {}) } },
    { $unwind: "$deadlines" },
    { $project: { _id: 0, lineId: "$_id", challanId: 1, reference: 1, workshopId: 1, materialName: 1, lifecycle: 1, assessment: "$deadlines", key: { $concat: ["$_id", ":", "$deadlines.kind"] } } },
    { $replaceWith: { $mergeObjects: ["$assessment", "$$ROOT"] } },
    { $unset: "assessment" },
    { $set: { evaluationDate, remainingDays: { $cond: [{ $ne: ["$dueDate", null] }, { $dateDiff: { startDate: { $toDate: evaluationDate }, endDate: { $toDate: "$dueDate" }, unit: "day" } }, null] }, historicalLate: { $and: [{ $ne: ["$dueDate", null] }, { $lt: ["$dueDate", evaluationDate] }, { $eq: ["$fulfilledByDue", false] }] } } },
    { $set: { monitoringState: { $switch: { branches: [
      { case: { $eq: ["$applicability", "NOT_APPLICABLE"] }, then: "NOT_APPLICABLE" },
      { case: { $or: [{ $ne: ["$reviewReason", null] }, { $eq: ["$remainingDays", null] }] }, then: "REQUIRES_REVIEW" },
      { case: "$fulfilled", then: "FULFILLED" },
      { case: { $lt: ["$remainingDays", 0] }, then: "OVERDUE" },
      { case: { $lte: ["$remainingDays", 7] }, then: "URGENT" },
      { case: { $lte: ["$remainingDays", 30] }, then: "ATTENTION" },
      { case: { $lte: ["$remainingDays", 90] }, then: "APPROACHING" },
    ], default: "ON_TRACK" } } } },
    { $match: { ...(filters.type ? { kind: filters.type } : {}), ...(filters.status ? { monitoringState: filters.status } : {}), ...(filters.after ? { key: { $gt: filters.after } } : {}) } },
  ];
}

type CountRow = { _id: string; count: number };
type Totals = { _id: { workshopId: string; unit: string } | null; activeLines: number; missingAcknowledgements: number; pendingLines: number; unmatchedLines: number; knownValue: Decimal128; unvaluedLines: number; outstandingLines: number };
type Current = { acknowledgementSubjects: number; matchedAcknowledgements: number; returnSubjects: number; matchedReturns: number };
function totalGroup(_id: unknown): Document { return { _id, activeLines: { $sum: 1 }, missingAcknowledgements: { $sum: { $cond: [{ $eq: ["$workshopAckQty", null] }, 1, 0] } }, pendingLines: { $sum: { $cond: [{ $ne: ["$current.pending", "0"] }, 1, 0] } }, unmatchedLines: { $sum: { $cond: [{ $ne: ["$current.unmatched", "0"] }, 1, 0] } }, outstandingLines: { $sum: { $cond: [{ $gt: ["$outstandingTotal", Decimal128.fromString("0")] }, 1, 0] } }, unvaluedLines: { $sum: { $cond: [{ $and: [{ $eq: ["$unitMaterialValue", null] }, { $gt: ["$outstandingTotal", Decimal128.fromString("0")] }] }, 1, 0] } }, knownValue: { $sum: { $multiply: ["$outstandingTotal", { $convert: { input: "$unitMaterialValue", to: "decimal", onNull: Decimal128.fromString("0") } }] } } }; }
function currentGroup(): Document { return { _id: null, acknowledgementSubjects: { $sum: 1 }, matchedAcknowledgements: { $sum: { $cond: [{ $eq: ["$workshopAckQty", "$dispatchedTotal"] }, 1, 0] } }, returnSubjects: { $sum: { $size: { $filter: { input: "$current.returnStates", as: "r", cond: { $ne: ["$$r.status", "WITHDRAWN"] } } } } }, matchedReturns: { $sum: { $cond: [{ $anyElementTrue: [{ $map: { input: "$current.conflicts", as: "c", in: { $in: ["$$c.family", ["OVER_RETURN_CLAIM", "AGGREGATE_INCONSISTENCY"]] } } }] }, 0, { $size: { $filter: { input: "$current.returnStates", as: "r", cond: { $eq: ["$$r.status", "MATCHED"] } } } }] } } }; }

export function reportingRepository(db: Db, tenant: string, session: ClientSession) {
  const { orgId } = tenantContext(tenant), options = { session };
  return {
    async overview(evaluationDate: string, since: Date, until: Date) {
      const value = await db.collection("organizations").aggregate<{ positionFacts: { totals: Totals[]; current: Current[]; deadlines: CountRow[] }[]; challans: CountRow[]; discrepancies: CountRow[]; monthly: CountRow[]; recentActivity: import("@/modules/platform/model").Audit[] }>([
        { $match: { _id: orgId, orgId } },
        { $lookup: { from: "challan_line_positions", pipeline: [
          { $match: { orgId, lifecycle: { $in: ["ACTIVE", "CLOSED"] }, current: { $exists: true } } },
          { $facet: {
            totals: [{ $match: { lifecycle: "ACTIVE" } }, { $group: totalGroup(null) }],
            current: [{ $group: currentGroup() }, { $project: { _id: 0 } }],
            deadlines: [...deadlinePipeline(orgId, evaluationDate, {}).slice(1), { $group: { _id: "$monitoringState", count: { $sum: 1 } } }],
          } },
        ], as: "positionFacts" } },
        { $lookup: { from: "challans", pipeline: [{ $match: { orgId } }, { $group: { _id: "$lifecycle", count: { $sum: 1 } } }], as: "challans" } },
        { $lookup: { from: "discrepancies", pipeline: [{ $match: { orgId, condition: { $ne: "CLEARED" } } }, { $group: { _id: "$status", count: { $sum: 1 } } }], as: "discrepancies" } },
        { $lookup: { from: "audit_events", pipeline: [{ $match: { orgId, recordedAt: { $gte: since, $lte: until }, action: { $in: ["ACK_FIRST_MUTUAL_MATCH", "RETURN_FIRST_MUTUAL_MATCH", "CHALLAN_REOPEN", "CHALLAN_REOPENED_BY_CORRECTION"] } } }, { $group: { _id: "$action", count: { $sum: 1 } } }], as: "monthly" } },
        { $lookup: { from: "audit_events", pipeline: [{ $match: { orgId } }, { $sort: { recordedAt: -1, _id: -1 } }, { $limit: 10 }], as: "recentActivity" } },
        { $project: { _id: 0, positionFacts: 1, challans: 1, discrepancies: 1, monthly: 1, recentActivity: 1 } },
      ], options).next();
      if (!value) throw new Error("Workspace summary unavailable.");
      return value;
    },
    register(filter: Partial<Pick<Challan, "lifecycle" | "workshopId">> = {}, after = "", limit = 100) {
      if (filter.workshopId) entityId.parse(filter.workshopId);
      if (after) entityId.parse(after);
      if (filter.lifecycle && !["DRAFT", "ACTIVE", "CLOSED", "CANCELLED"].includes(filter.lifecycle) || !Number.isInteger(limit) || limit < 1 || limit > 101) throw new Error("Invalid register query.");
      return db.collection("challans").aggregate<Challan & { lines: MaterialLine[]; positions: Position[]; workshops: Workshop[]; conflictCounts: { count: number }[] }>([
        { $match: { orgId, ...filter, ...(after ? { _id: { $gt: after } } : {}) } }, { $sort: { _id: 1 } }, { $limit: limit },
        ...[{ from: "challan_lines", as: "lines" }, { from: "challan_line_positions", as: "positions" }].map(({ from, as }) => ({ $lookup: { from, let: { challan: "$_id" }, pipeline: [{ $match: { orgId, $expr: { $eq: ["$challanId", "$$challan"] } } }, { $sort: { lineIndex: 1 } }, { $limit: 51 }], as } })),
        { $lookup: { from: "workshops", let: { workshop: "$workshopId" }, pipeline: [{ $match: { orgId, $expr: { $eq: ["$_id", "$$workshop"] } } }, { $project: { name: 1 } }], as: "workshops" } },
        { $lookup: { from: "discrepancies", let: { challan: "$_id" }, pipeline: [{ $match: { orgId, condition: { $ne: "CLEARED" }, $expr: { $eq: ["$challanId", "$$challan"] } } }, { $count: "count" }], as: "conflictCounts" } },
      ], options).toArray();
    },
    deadlines(evaluationDate: string, filters: { workshopId?: string; type?: string; status?: string; after?: string } = {}, limit = 100) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 101) throw new Error("Invalid reporting page limit.");
      return db.collection("challan_line_positions").aggregate<ReturnType<typeof import("@/modules/platform/queries").deadlineRows>[number] & { key: string }>([...deadlinePipeline(orgId, evaluationDate, filters), { $sort: { key: 1 } }, { $limit: limit }], options).toArray();
    },
    deadlineCounts(evaluationDate: string) {
      return db.collection("challan_line_positions").aggregate<{ _id: string; count: number }>([...deadlinePipeline(orgId, evaluationDate, {}), { $group: { _id: "$monitoringState", count: { $sum: 1 } } }], options).toArray();
    },
    async positions(input: { workshopId?: string; outstandingOnly?: boolean; queueOnly?: boolean; queueType?: string; after?: string; limit?: number } = {}) {
      if (input.workshopId) entityId.parse(input.workshopId);
      if (input.after) entityId.parse(input.after);
      const limit = input.limit ?? 100;
      if (!Number.isInteger(limit) || limit < 1 || limit > 101) throw new Error("Invalid reporting page limit.");
      const queue = input.queueType === "ACKNOWLEDGEMENT" ? { workshopAckQty: null } : input.queueType === "RETURN_RECEIPT" ? { "current.pending": { $ne: "0" } } : input.queueType === "UNMATCHED_RECEIPT" ? { "current.unmatched": { $ne: "0" } } : { $or: [{ "current.pending": { $ne: "0" } }, { "current.unmatched": { $ne: "0" } }, { workshopAckQty: null }] };
      return db.collection<Position>("challan_line_positions").aggregate<Position & { workshopName: string }>([
        { $match: { orgId, lifecycle: "ACTIVE", current: { $exists: true }, ...(input.workshopId ? { workshopId: input.workshopId } : {}), ...(input.after ? { _id: { $gt: input.after } } : {}), ...(input.outstandingOnly ? { outstandingTotal: { $gt: Decimal128.fromString("0") } } : {}), ...(input.queueOnly ? queue : {}) } }, { $sort: { _id: 1 } }, { $limit: limit },
        { $lookup: { from: "workshops", let: { workshop: "$workshopId" }, pipeline: [{ $match: { orgId, $expr: { $eq: ["$_id", "$$workshop"] } } }, { $project: { name: 1, _id: 0 } }], as: "workshops" } },
        { $set: { workshopName: { $ifNull: [{ $arrayElemAt: ["$workshops.name", 0] }, "Workshop"] } } }, { $unset: "workshops" },
      ], options).toArray();
    },
    async totals(workshopIds?: string[]) {
      if (workshopIds) { if (workshopIds.length > 101) throw new Error("Too many workshops."); workshopIds.forEach(id => entityId.parse(id)); }
      return db.collection<Position>("challan_line_positions").aggregate<{
        _id: { workshopId: string; unit: string }; activeLines: number; missingAcknowledgements: number; pendingLines: number; unmatchedLines: number; knownValue: Decimal128; unvaluedLines: number; outstandingLines: number;
      }>([
        { $match: { orgId, lifecycle: "ACTIVE", current: { $exists: true }, ...(workshopIds ? { workshopId: { $in: workshopIds } } : {}) } },
        { $group: totalGroup({ workshopId: "$workshopId", unit: "$unit" }) },
      ], options).toArray();
    },
    async workshopCounts(ids: string[]) {
      if (ids.length > 101) throw new Error("Too many workshops."); ids.forEach(id => entityId.parse(id));
      const active = await db.collection("challans").aggregate<{ _id: string; count: number }>([{ $match: { orgId, workshopId: { $in: ids }, lifecycle: "ACTIVE" } }, { $group: { _id: "$workshopId", count: { $sum: 1 } } }], options).toArray();
      const conflicts = await db.collection("discrepancies").aggregate<{ _id: string; count: number }>([{ $match: { orgId, workshopId: { $in: ids }, condition: { $ne: "CLEARED" } } }, { $group: { _id: "$workshopId", count: { $sum: 1 } } }], options).toArray();
      return { active, conflicts };
    },
    async counts() {
      const challans = await db.collection("challans").aggregate<{ _id: string; count: number }>([{ $match: { orgId } }, { $group: { _id: "$lifecycle", count: { $sum: 1 } } }], options).toArray();
      const discrepancies = await db.collection("discrepancies").aggregate<{ _id: string; count: number }>([{ $match: { orgId, condition: { $ne: "CLEARED" } } }, { $group: { _id: "$status", count: { $sum: 1 } } }], options).toArray();
      return { challans, discrepancies };
    },
    async milestones(since: Date, until: Date) {
      return db.collection("audit_events").aggregate<{ _id: string; count: number }>([{ $match: { orgId, recordedAt: { $gte: since, $lte: until }, action: { $in: ["ACK_FIRST_MUTUAL_MATCH", "RETURN_FIRST_MUTUAL_MATCH", "CHALLAN_REOPEN", "CHALLAN_REOPENED_BY_CORRECTION"] } } }, { $group: { _id: "$action", count: { $sum: 1 } } }], options).toArray();
    },
    async currentReconciliation() {
      return db.collection("challan_line_positions").aggregate<{ acknowledgementSubjects: number; matchedAcknowledgements: number; returnSubjects: number; matchedReturns: number }>([
        { $match: { orgId, lifecycle: { $in: ["ACTIVE", "CLOSED"] }, current: { $exists: true } } },
        { $group: currentGroup() },
        { $project: { _id: 0 } },
      ], options).next();
    },
    recentActivity() {
      return db.collection<import("@/modules/platform/model").Audit>("audit_events").find({ orgId }, options).sort({ recordedAt: -1, _id: -1 }).limit(10).toArray();
    },
  };
}
