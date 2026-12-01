export function Badge({ value }: { value: string }) {
  return <span className={`badge ${["OPEN", "DISPUTED", "REOPENED", "OVERDUE"].includes(value) ? "red" : ["MATCHED", "RECONCILED", "CLOSED", "FULFILLED"].includes(value) ? "green" : ""}`}>{value.replaceAll("_", " ")}</span>;
}
