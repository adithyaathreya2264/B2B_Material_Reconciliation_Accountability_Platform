// Only facts affecting comparison belong in a semantic fingerprint. Revision
// IDs, representative spelling, references and notes remain in audit evidence.
const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" ? v as Record<string, unknown> : {};
const decimal = (v: unknown) => typeof v === "string" ? v.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") : v ?? null;
export function semanticBasis(family: string, value: unknown) {
  const basis = object(value);
  if (family === "ACK_MISMATCH") {
    const ack = object(basis.acknowledgement);
    return { dispatched: decimal(basis.dispatched), acknowledgement: { quantity: decimal(ack.quantity), receiptDate: ack.receiptDate ?? null } };
  }
  if (family === "RETURN_MISMATCH") {
    const report = object(basis.report);
    const receipts = Array.isArray(basis.receipts) ? basis.receipts.map(object).map(r => ({ id: r.id, accepted: decimal(r.accepted), rejected: decimal(r.rejected), receiptDate: r.receiptDate, reportId: r.reportId ?? null })).sort((a, b) => String(a.id).localeCompare(String(b.id))) : [];
    return { report: { id: report.id, quantity: decimal(report.quantity), withdrawn: Boolean(report.withdrawn), returnDispatchDate: report.returnDispatchDate, inspectionComplete: Boolean(report.inspectionComplete), explicitlyDisputed: Boolean(report.explicitlyDisputed) }, receipts };
  }
  return { quantity: decimal(basis.quantity) };
}
