import { date } from "./validation";
import { quantity } from "../materials/domain/decimal";

export const DEADLINE_POLICY = "CGST_19_143_2026-12-01_V1";
export function calendarAnniversary(basis: string, years: number): string {
  date.parse(basis);
  const [year, month, day] = basis.split("-").map(Number);
  const last = new Date(Date.UTC(year + years, month, 0)).getUTCDate();
  return `${year + years}-${String(month).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}
export function deadlineAssessment(input: {
  kind: "STATUTORY" | "OPERATIONAL"; category: string; basisDate: string | null;
  dueDate?: string | null; basis: string; basisEventId?: string | null; evaluationDate: string;
  dispatched: string; receipts: { accepted: string; rejected: string; receiptDate: string }[];
  reviewReason?: string;
}) {
  date.parse(input.evaluationDate);
  const exempt = input.kind === "STATUTORY" && input.category === "EXEMPT";
  const years = input.category === "INPUT" ? 1 : input.category === "CAPITAL_GOOD" ? 3 : null;
  // Feb-29 has no corresponding anniversary in these periods. Surface the
  // conservative clamped date but require review of its legal boundary.
  const leapReview = input.kind === "STATUTORY" && input.basisDate?.endsWith("-02-29");
  const reviewReason = input.reviewReason ?? (input.kind === "STATUTORY" && !exempt && (!years || !input.basisDate) ? "Category or commencement evidence requires review." : leapReview ? "Leap-day legal boundary requires review; the displayed date is conservative." : undefined);
  const dueDate = exempt ? null : input.kind === "OPERATIONAL" ? input.dueDate ?? null : input.basisDate && years ? calendarAnniversary(input.basisDate, years) : null;
  const remainingDays = dueDate ? Math.round((Date.parse(dueDate + "T00:00:00Z") - Date.parse(input.evaluationDate + "T00:00:00Z")) / 86400000) : null;
  const dispatched = quantity(input.dispatched, "KG");
  const receivedBy = (cutoff: string) => input.receipts.filter(r => r.receiptDate <= cutoff).reduce((sum, r) => sum + quantity(r.accepted, "KG") + quantity(r.rejected, "KG"), 0n);
  const fulfilled = receivedBy(input.evaluationDate) >= dispatched;
  const historicalLate = dueDate && input.evaluationDate > dueDate ? receivedBy(dueDate) < dispatched : false;
  const monitoringState = exempt ? "NOT_APPLICABLE" : reviewReason || remainingDays === null ? "REQUIRES_REVIEW" : fulfilled ? "FULFILLED" : remainingDays < 0 ? "OVERDUE" : remainingDays <= 7 ? "URGENT" : remainingDays <= 30 ? "ATTENTION" : remainingDays <= 90 ? "APPROACHING" : "ON_TRACK";
  return { kind: input.kind, category: input.category, applicability: exempt ? "NOT_APPLICABLE" : reviewReason ? "REQUIRES_REVIEW" : "APPLICABLE", dueDate, remainingDays, monitoringState, fulfilled, fulfilledByDue: dueDate ? receivedBy(dueDate) >= dispatched : null, historicalLate: Boolean(historicalLate), basis: input.basis, basisDate: input.basisDate, basisEventId: input.basisEventId ?? null, evaluationDate: input.evaluationDate, policyVersion: input.kind === "OPERATIONAL" ? "OPERATIONAL_V2" : DEADLINE_POLICY, reviewReason: reviewReason ?? null };
}
export function reassessDeadline<T extends ReturnType<typeof deadlineAssessment>>(row: T, evaluationDate: string): T {
  date.parse(evaluationDate);
  const remainingDays = row.dueDate ? Math.round((Date.parse(row.dueDate + "T00:00:00Z") - Date.parse(evaluationDate + "T00:00:00Z")) / 86400000) : null;
  const monitoringState = row.applicability === "NOT_APPLICABLE" ? "NOT_APPLICABLE" : row.reviewReason || remainingDays === null ? "REQUIRES_REVIEW" : row.fulfilled ? "FULFILLED" : remainingDays < 0 ? "OVERDUE" : remainingDays <= 7 ? "URGENT" : remainingDays <= 30 ? "ATTENTION" : remainingDays <= 90 ? "APPROACHING" : "ON_TRACK";
  return { ...row, evaluationDate, remainingDays, monitoringState, historicalLate: Boolean(row.dueDate && evaluationDate > row.dueDate && !row.fulfilledByDue) };
}
