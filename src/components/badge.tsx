export function Badge({ value }: { value: string }) {
  return <span className={`badge ${["OPEN", "DISPUTED", "REOPENED", "OVERDUE"].includes(value) ? "red" : ["MATCHED", "RECONCILED", "CLOSED", "FULFILLED"].includes(value) ? "green" : ["PENDING", "PARTIALLY_MATCHED", "REQUIRES_REVIEW", "APPROACHING", "ATTENTION", "URGENT", "EXPLAINED", "UNDER_REVIEW"].includes(value) ? "amber" : ["ACTIVE", "ON_TRACK", "CONFIGURED"].includes(value) ? "blue" : ""}`}>{value.replaceAll("_", " ")}</span>;
}
