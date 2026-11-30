"use client";
import { useState } from "react";
import Link from "next/link";
import type { ChallanDetail } from "@/modules/platform/queries";
import { Feedback, useMutation } from "./forms";
type DraftLine = { lineId?: string; materialName: string; materialCode: string; quantity: string; unit: string; category: string; unitMaterialValue: string; processingInstructions: string; notes: string };
const blank = (): DraftLine => ({ materialName: "", materialCode: "", quantity: "", unit: "PCS", category: "UNCLASSIFIED", unitMaterialValue: "", processingInstructions: "", notes: "" });
export function ChallanEditor({ detail, workshops, today }: { detail?: ChallanDetail; workshops: { _id: string; name: string; status: string }[]; today: string }) {
  const [lines, setLines] = useState<DraftLine[]>(detail ? detail.lines.map(l => ({ lineId: l.lineId, materialName: l.materialName ?? "", materialCode: l.materialCode ?? "", quantity: l.quantity ?? "", unit: l.unit ?? "", category: l.category, unitMaterialValue: l.unitMaterialValue ?? "", processingInstructions: l.processingInstructions ?? "", notes: l.notes ?? "" })) : [blank()]);
  const mutation = useMutation(detail?.revision);
  const change = (index: number, key: keyof DraftLine, value: string) => setLines(rows => rows.map((r, i) => i === index ? { ...r, [key]: value } : r));
  return <form aria-label="Save challan draft" className="editor min-w-0" aria-busy={mutation.pending} onSubmit={async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const payload = { reference: values.reference || null, workshopId: values.workshopId || null, challanDate: values.challanDate || null, dispatchDate: values.dispatchDate || null, dispatchSource: values.dispatchSource || null, expectedReturnDate: values.expectedReturnDate || null, processingDescription: values.processingDescription, sourceDocumentRef: values.sourceDocumentRef, notes: values.notes,
      lines: lines.map(l => ({ ...l, materialName: l.materialName || null, quantity: l.quantity || null, unit: l.unit || null, unitMaterialValue: l.unitMaterialValue || null })), ...(detail ? { expectedRevision: detail.revision } : {}) };
    await mutation.submit(detail ? `/api/v1/challans/${detail.challanId}` : "/api/v1/challans", payload, detail ? "PATCH" : "POST", "/challans/:id");
  }}>
    <section className="panel"><h2>Dispatch information</h2><p>Saving a draft does not change material balances. You will review and confirm dispatch separately.</p><p>Source: {detail?.provenance === "MCP_DRAFT" ? "Claude via MCP — review every interpreted field before confirming." : "Manual entry"}{detail && ` · Current saved revision ${detail.revision}`}</p>{!workshops.some(w => w.status === "ACTIVE") && <p className="notice">Register an active workshop before confirming. <Link href="/workshops">Open workshop directory</Link>. You can save this draft now.</p>}
      <div className="form-grid">
        <label>Challan reference<input name="reference" maxLength={64} defaultValue={detail?.reference ?? ""} /></label>
        <label>Workshop<select aria-label="Workshop" name="workshopId" defaultValue={detail?.workshopId ?? ""}><option value="">Select a workshop</option>{workshops.map(w => <option key={w._id} value={w._id}>{w.name}{w.status === "INACTIVE" ? " (inactive)" : ""}</option>)}</select></label>
        <label>Challan date<input type="date" name="challanDate" defaultValue={detail ? detail.challanDate ?? "" : today} /></label>
        <label>Actual dispatch date<input type="date" name="dispatchDate" defaultValue={detail ? detail.dispatchDate ?? "" : today} /></label>
        <label>Dispatch source<select aria-label="Dispatch source" name="dispatchSource" defaultValue={detail ? detail.dispatchSource ?? "" : "PRINCIPAL_PREMISES"}><option value="">Unknown</option><option value="PRINCIPAL_PREMISES">Manufacturer premises</option><option value="DIRECT_SUPPLIER">Direct supplier delivery</option></select><small>Direct supplier statutory commencement requires verified workshop receipt evidence and policy. Assessment currently requires review.</small></label>
        <label>Expected return date<input type="date" name="expectedReturnDate" defaultValue={detail?.expectedReturnDate ?? ""} /></label>
        <label>Processing description<input name="processingDescription" defaultValue={detail?.processingDescription} maxLength={2000} /></label>
        <label>Source document reference<input name="sourceDocumentRef" defaultValue={detail?.sourceDocumentRef} maxLength={200} /></label>
      </div>
    </section>
    <section className="panel"><div className="section-head"><h2>Materials <span className="muted">{lines.length}/50</span></h2><button type="button" disabled={lines.length >= 50} onClick={() => setLines(rows => [...rows, blank()])}>+ Add material</button></div>
      {lines.map((line, index) => <fieldset key={line.lineId ?? index}><legend>Material {index + 1}</legend><div className="form-grid">
        <label>Material name<input value={line.materialName} maxLength={200} onChange={e => change(index, "materialName", e.target.value)} /></label>
        <label>Material code<input value={line.materialCode} maxLength={100} onChange={e => change(index, "materialCode", e.target.value)} /></label>
        <label>Dispatched quantity<input aria-label="Dispatched quantity" inputMode={line.unit === "PCS" ? "numeric" : "decimal"} value={line.quantity} onChange={e => change(index, "quantity", e.target.value)} /><small>{line.unit === "PCS" ? "Whole pieces only." : "Up to 3 decimal places."} Leave unknown values blank.</small></label>
        <label>Unit<select aria-label="Unit" value={line.unit} onChange={e => change(index, "unit", e.target.value)}><option value="">Unknown — select a unit</option><option value="PCS">Pieces (PCS)</option><option value="KG">Kilograms (KG)</option></select></label>
        <label>Material category<select aria-label="Material category" value={line.category} onChange={e => change(index, "category", e.target.value)}>{["UNCLASSIFIED", "INPUT", "CAPITAL_GOOD", "EXEMPT"].map(c => <option key={c} value={c}>{c.replaceAll("_", " ")}</option>)}</select></label>
        <label>Unit material value (INR, optional)<input aria-label="Unit material value (INR, optional)" inputMode="decimal" value={line.unitMaterialValue} onChange={e => change(index, "unitMaterialValue", e.target.value)} /><small>Blank means unknown. Enter 0 only when the value is known to be zero.</small></label>
        <label>Processing instructions<textarea value={line.processingInstructions} maxLength={2000} onChange={e => change(index, "processingInstructions", e.target.value)} /></label>
        <label>Line notes<textarea value={line.notes} maxLength={2000} onChange={e => change(index, "notes", e.target.value)} /></label>
      </div><button className="danger-text" type="button" onClick={() => setLines(rows => rows.filter((_, i) => i !== index))}>Remove material</button></fieldset>)}
      {!lines.length && <p className="empty">No material lines. You can save an incomplete draft.</p>}
    </section>
    <section className="panel"><label>Internal notes<textarea name="notes" defaultValue={detail?.notes} maxLength={2000} /></label><div className="actions"><button className="primary" disabled={mutation.pending || mutation.blocked}>{mutation.pending ? "Saving…" : "Save draft"}</button><a className="button" href={detail ? `/challans/${detail.challanId}` : "/challans"}>Cancel</a></div><Feedback state={mutation} /></section>
  </form>;
}
