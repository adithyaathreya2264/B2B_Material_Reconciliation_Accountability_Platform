import type { Challan, MaterialLine } from "./model";
import { quantity } from "../materials/domain/decimal";
import { businessToday } from "./validation";
export type ReviewIssue = { path: string; message: string };
export function draftIssues(c: Pick<Challan, "reference" | "workshopId" | "challanDate" | "dispatchDate" | "dispatchSource" | "expectedReturnDate">, lines: MaterialLine[], workshopActive = true): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  for (const [field, label] of [["reference", "Challan reference"], ["workshopId", "Workshop"], ["challanDate", "Challan date"], ["dispatchDate", "Actual dispatch date"], ["dispatchSource", "Dispatch source"]] as const) {
    if (!c[field]) issues.push({ path: field, message: `${label} is required before confirmation.` });
  }
  if (c.workshopId && !workshopActive) issues.push({ path: "workshopId", message: "Select an active workshop before confirmation." });
  if (!lines.length) issues.push({ path: "lines", message: "Add at least one material line before confirmation." });
  if (c.dispatchDate && c.dispatchDate > businessToday()) issues.push({ path: "dispatchDate", message: "Actual dispatch cannot be in the future." });
  if (c.challanDate && c.challanDate > businessToday()) issues.push({ path: "challanDate", message: "Challan date cannot be in the future." });
  if (c.expectedReturnDate && c.dispatchDate && c.expectedReturnDate < c.dispatchDate) issues.push({ path: "expectedReturnDate", message: "Expected return cannot precede dispatch." });
  for (const [index, line] of lines.entries()) {
    if (!line.itemName) issues.push({ path: `lines.${index}.materialName`, message: "Enter a material name." });
    if (!line.unit) issues.push({ path: `lines.${index}.unit`, message: "Select a measurement unit." });
    if (line.dispatchedQty === null) issues.push({ path: `lines.${index}.quantity`, message: "Enter the known dispatched quantity." });
    else if (line.unit) {
      try { quantity(line.dispatchedQty.toString(), line.unit, true); }
      catch { issues.push({ path: `lines.${index}.quantity`, message: "Confirmation requires a positive quantity with valid unit precision." }); }
    }
  }
  return issues;
}
