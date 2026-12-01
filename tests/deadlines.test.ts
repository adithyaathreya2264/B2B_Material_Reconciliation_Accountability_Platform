import { describe, expect, it } from "vitest";
import { calendarAnniversary, deadlineAssessment } from "../src/modules/platform/deadlines";
const base = { kind: "STATUTORY" as const, category: "INPUT", basisDate: "2025-12-01", basis: "DISPATCH_DATE", evaluationDate: "2026-12-01", dispatched: "10", receipts: [] };
describe("versioned deadline monitoring", () => {
  it("uses calendar years and clamps leap-day candidates for explicit review", () => {
    expect(calendarAnniversary("2024-02-29", 1)).toBe("2025-02-28");
    expect(deadlineAssessment({ ...base, basisDate: "2024-02-29" })).toMatchObject({ dueDate: "2025-02-28", monitoringState: "REQUIRES_REVIEW" });
    expect(deadlineAssessment({ ...base, category: "CAPITAL_GOOD" }).dueDate).toBe("2028-12-01");
  });
  it.each([["2026-09-01", "ON_TRACK", 91], ["2026-09-02", "APPROACHING", 90], ["2026-10-31", "APPROACHING", 31], ["2026-11-01", "ATTENTION", 30], ["2026-11-23", "ATTENTION", 8], ["2026-11-24", "URGENT", 7], ["2026-12-01", "URGENT", 0], ["2026-12-02", "OVERDUE", -1]])("evaluates %s deterministically", (evaluationDate, monitoringState, remainingDays) => {
    expect(deadlineAssessment({ ...base, evaluationDate: String(evaluationDate) })).toMatchObject({ monitoringState, remainingDays });
  });
  it("separates fulfilled current obligations from late physical history", () => {
    const result = deadlineAssessment({ ...base, evaluationDate: "2026-12-03", receipts: [{ accepted: "10", rejected: "0", receiptDate: "2026-12-02" }] });
    expect(result).toMatchObject({ fulfilled: true, historicalLate: true, monitoringState: "FULFILLED" });
    expect(deadlineAssessment({ ...base, evaluationDate: "2026-12-03", receipts: [{ accepted: "8", rejected: "2", receiptDate: "2026-12-01" }] })).toMatchObject({ historicalLate: false, monitoringState: "FULFILLED" });
  });
  it("does not infer direct-delivery commencement, unclassified policy or exemptions", () => {
    expect(deadlineAssessment({ ...base, basisDate: null })).toMatchObject({ dueDate: null, monitoringState: "REQUIRES_REVIEW" });
    expect(deadlineAssessment({ ...base, category: "UNCLASSIFIED" }).monitoringState).toBe("REQUIRES_REVIEW");
    expect(deadlineAssessment({ ...base, category: "EXEMPT" })).toMatchObject({ dueDate: null, monitoringState: "NOT_APPLICABLE" });
  });
  it("keeps fulfilled operational lines out of the overdue queue", () => {
    expect(deadlineAssessment({ ...base, kind: "OPERATIONAL", dueDate: "2026-11-01", receipts: [{ accepted: "10", rejected: "0", receiptDate: "2026-10-30" }] })).toMatchObject({ monitoringState: "FULFILLED", historicalLate: false });
  });
});
