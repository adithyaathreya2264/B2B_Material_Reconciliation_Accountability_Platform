import type { Challan, Position } from "./model";
import { bson, type loadEvidence } from "./evidence";
import { deadlineRows } from "./queries";

export function reportingProjections(challan: Challan, evidence: Awaited<ReturnType<typeof loadEvidence>>) {
  const deadlines = deadlineRows(challan, evidence.lines, evidence.effective);
  return evidence.effective.map(e => {
    const p = e.position;
    const fields: Omit<Position, "_id" | "orgId"> = { challanId: challan._id, unit: e.line.unit!, dispatchedTotal: bson(p.dispatched), acceptedTotal: bson(p.accepted), rejectedTotal: bson(p.rejected), outstandingTotal: bson(p.outstanding), workshopAckQty: p.acknowledged === null ? null : bson(p.acknowledged), workshopClaimedTotal: bson(p.claimed), workshopPositionState: p.workshopPositionState, projectionVersion: challan.revision, updatedAt: new Date(), current: p, workshopId: challan.workshopId!, lifecycle: challan.lifecycle, reference: challan.reference, materialName: e.line.itemName, unitMaterialValue: e.line.unitValue?.toString() ?? null, dispatchDate: challan.dispatchDate, expectedReturnDate: challan.expectedReturnDate, deadlines: deadlines.filter(d => d.lineId === e.line._id) };
    return { lineId: e.line._id, fields };
  });
}
