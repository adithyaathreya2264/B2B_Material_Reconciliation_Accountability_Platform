import { z } from "zod";
import { quantity, unitValue } from "../materials/domain/decimal";
export const id = z.uuid();
export const revision = z.string().regex(/^[1-9]\d{0,9}$/).refine(v => BigInt(v) < 2147483647n);
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(v + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "1900-01-01";
}, "Enter a valid calendar date.");
export const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();
export const decimal = z.string().max(32).regex(/^(0|[1-9]\d*)(\.\d+)?$/);
export const reason = text(1000);
const notes = optionalText(2000);
export const profile = z.object({ name: text(200), ownerName: text(200), phone: optionalText(30), gstin: optionalText(15), address: optionalText(1000) }).strict();
export const workshopInput = z.object({ name: text(200), processingType: text(200), contactPerson: optionalText(200), phone: optionalText(30), email: z.union([z.email(), z.literal("")]).optional(), gstin: optionalText(15), address: optionalText(1000), notes }).strict();
export const lineInput = z.object({ lineId: id.optional(), materialName: text(200).nullable().optional(), materialCode: optionalText(100), quantity: decimal.nullable().optional(), unit: z.enum(["PCS", "KG"]).nullable().optional(), category: z.enum(["INPUT", "CAPITAL_GOOD", "EXEMPT", "UNCLASSIFIED"]).default("UNCLASSIFIED"), unitMaterialValue: decimal.nullable().optional(), processingInstructions: optionalText(2000), notes }).strict().superRefine((v, ctx) => {
  try { if (v.quantity != null) quantity(v.quantity, v.unit ?? "KG"); if (v.unitMaterialValue != null) unitValue(v.unitMaterialValue); }
  catch { ctx.addIssue({ code: "custom", message: "Quantity or value exceeds the permitted precision or range." }); }
});
export const draftFields = { reference: text(64).nullable().optional(), workshopId: id.nullable().optional(), challanDate: date.nullable().optional(), dispatchDate: date.nullable().optional(), dispatchSource: z.enum(["PRINCIPAL_PREMISES", "DIRECT_SUPPLIER"]).nullable().optional(), expectedReturnDate: date.nullable().optional(), processingDescription: optionalText(2000), sourceDocumentRef: optionalText(200), notes, lines: z.array(lineInput).max(50).default([]) };
export const draftInput = z.object(draftFields).strict();
export const editDraftInput = z.object({ ...draftFields, lines: z.array(lineInput).max(50).optional(), expectedRevision: revision }).strict();
export const commandRevision = z.object({ expectedRevision: revision }).strict();
export const reasonedRevision = z.object({ expectedRevision: revision, reason }).strict();
export const grantInput = z.object({ expectedRevision: revision, expiresAt: z.iso.datetime().optional(), replaceGrantId: id.optional() }).strict();
export const receiptLine = z.object({ lineId: id, reportLineId: id.nullable().optional(), acceptedQuantity: decimal, rejectedQuantity: decimal, rejectionReason: optionalText(1000) }).strict();
export const receiptInput = z.object({ expectedRevision: revision, receiptDate: date, lines: z.array(receiptLine).min(1).max(50) }).strict();
export const inspectionInput = z.object({ expectedRevision: revision, reportRevisionId: id, inspectionState: z.enum(["COMPLETE", "INCOMPLETE"]), explicitlyDisputed: z.boolean(), inspectionDate: date, reason: optionalText(1000) }).strict();
export const receiptCorrectionInput = z.object({ expectedRevision: revision, targetEventId: id, correctedAcceptedQuantity: decimal, correctedRejectedQuantity: decimal, rejectionReason: optionalText(1000), receiptDate: date, reason }).strict();
export const dispatchCorrectionInput = z.object({ expectedRevision: revision, targetEventId: id, correctedQuantity: decimal, reason }).strict();
export const allocationInput = z.object({ expectedRevision: revision, action: z.enum(["LINK", "UNLINK"]), reportLineId: id.optional(), reason }).strict();
export const acknowledgementInput = z.object({ expectedRevision: revision, submittedByName: text(200), receiptDate: date, notes, lines: z.array(z.object({ lineId: id, receivedQuantity: decimal }).strict()).min(1).max(50) }).strict();
export const acknowledgementCorrectionInput = z.object({ expectedRevision: revision, previousRevisionId: id, receivedQuantity: decimal, receiptDate: date, submittedByName: text(200), reason, notes }).strict();
export const returnInput = z.object({ expectedRevision: revision, submittedByName: text(200), returnDispatchDate: date, returnReference: optionalText(64), notes, lines: z.array(z.object({ lineId: id, reportedQuantity: decimal }).strict()).min(1).max(50) }).strict();
export const returnRevisionInput = z.object({ expectedRevision: revision, previousRevisionId: id, action: z.enum(["CORRECTION", "WITHDRAWAL"]), reportedQuantity: decimal.optional(), returnDispatchDate: date, returnReference: optionalText(64), submittedByName: text(200), reason, notes }).strict().superRefine((value, ctx) => {
  if (value.action === "CORRECTION" && value.reportedQuantity === undefined) ctx.addIssue({ code: "custom", path: ["reportedQuantity"], message: "A corrected quantity is required." });
  if (value.action === "WITHDRAWAL" && value.reportedQuantity !== undefined && !/^0(?:\.0+)?$/.test(value.reportedQuantity)) ctx.addIssue({ code: "custom", path: ["reportedQuantity"], message: "A withdrawal cannot carry a positive reported quantity." });
});
export const investigationInput = z.object({ expectedRevision: revision, action: z.enum(["START_REVIEW", "ADD_NOTE", "EXPLAIN"]), note: reason }).strict();
export const metadataCorrectionInput = z.object({ expectedRevision: revision, unitMaterialValue: decimal.nullable().optional(), category: z.enum(["INPUT", "CAPITAL_GOOD", "EXEMPT", "UNCLASSIFIED"]).optional(), dispatchDate: date.optional(), expectedReturnDate: date.nullable().optional(), reason }).strict();
export function businessToday(): string { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
