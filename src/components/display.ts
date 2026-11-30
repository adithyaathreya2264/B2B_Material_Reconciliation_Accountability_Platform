export function rupees(value: string | null) {
  if (value === null) return "Not valued";
  const [whole, fraction = "00"] = value.split(".");
  const tail = whole.slice(-3), head = whole.slice(0, -3);
  return `₹${head ? head.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," : ""}${tail}.${fraction.padEnd(2, "0")}`;
}
export function dateLabel(value?: string | Date | null, time = false) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", ...(time ? { hour: "2-digit", minute: "2-digit", timeZoneName: "short" } : {}) }).format(new Date(typeof value === "string" && value.length === 10 ? value + "T00:00:00Z" : value));
}
