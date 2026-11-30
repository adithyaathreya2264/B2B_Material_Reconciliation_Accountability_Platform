"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PortalDetail } from "@/modules/platform/queries";
import { MutationForm, type Field } from "./forms";
import { dateLabel } from "./display";
export function Exchange() {
  const router = useRouter(), started = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (started.current) return; started.current = true;
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    history.replaceState(null, "", location.pathname);
    void (async () => {
      if (!token) throw new Error("This link has no access token. Ask the manufacturer for a new link.");
      const r = await fetch("/api/v1/workshop-portal/exchange", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error?.message ?? "Access unavailable.");
      router.replace(result.data.portalUrl);
    })().catch(e => setError(e instanceof Error ? e.message : "Access unavailable."));
  }, [router]);
  return <section className="panel"><h1>Workshop access</h1>{error ? <p role="alert" className="notice error">{error}</p> : <p role="status">Checking your access link…</p>}</section>;
}
export function Portal({ detail: c, grantId, today }: { detail: PortalDetail; grantId: string; today: string }) {
  const base = `/api/v1/workshop-portal/${grantId}`, fixed = { expectedRevision: c.revision };
  const representative: Field = { name: "submittedByName", label: "Your name", required: true, maxLength: 200 };
  const reason: Field = { name: "reason", label: "Reason for correction", type: "textarea", required: true };
  return <>
    <header className="portal-head"><span className="eyebrow">SHARED MATERIAL RECORD</span><h1>{c.organizationName}</h1><p>{c.reference} · {c.workshopName}</p><span className="badge">{c.lifecycle}</span><p>Your entries are recorded independently. Your name is self-declared; this link grants access only to this challan.</p></header>
    {c.lines.map(line => <section className="panel" key={line.lineId}><h2>{line.materialName}</h2><p className="lead">Manufacturer dispatch: <strong>{line.dispatched} {line.unit}</strong></p>
      <p>Acknowledged receipt: <strong>{line.acknowledgement ? `${line.acknowledgement.quantity} ${line.unit}` : "Not yet acknowledged"}</strong></p>
      {c.lifecycle === "ACTIVE" && <>
        {c.allowedActions.includes("ACKNOWLEDGE") && (!line.acknowledgement ? <details open><summary>Acknowledge material received</summary><MutationForm url={`${base}/acknowledgements`} fixed={fixed} confirm="Record your actual received count independently? Check the material, quantity and receipt date." fields={[representative, { name: "receiptDate", label: "Actual received date", type: "date", required: true, defaultValue: today }, { name: "receivedQuantity", label: `Actual received quantity (${line.unit})`, required: true, hint: "Enter your actual count. Zero is valid." }, { name: "notes", label: "Notes (required if count differs)", type: "textarea" }]} label="Record acknowledgement" transform={values => ({ ...fixed, submittedByName: values.submittedByName, receiptDate: values.receiptDate, notes: values.notes, lines: [{ lineId: line.lineId, receivedQuantity: values.receivedQuantity }] })} /></details>
          : <details><summary>Correct your acknowledgement</summary><MutationForm url={`${base}/acknowledgements/${line.lineId}/corrections`} fixed={{ ...fixed, previousRevisionId: line.acknowledgement.revisionId }} fields={[representative, { name: "receivedQuantity", label: `Correct received quantity (${line.unit})`, required: true, defaultValue: line.acknowledgement.quantity }, { name: "receiptDate", label: "Received date", type: "date", required: true, defaultValue: line.acknowledgement.receiptDate }, reason]} label="Append acknowledgement correction" confirm="Append your revised received count? Earlier statements remain in history." /></details>)}
        {c.allowedActions.includes("REPORT_RETURN") && <details><summary>Report a material return</summary><MutationForm resetOnSuccess url={`${base}/return-reports`} fixed={fixed} confirm="Record this as a new return shipment? Only report material actually dispatched back. Manufacturer receipt is recorded separately." fields={[representative, { name: "returnDispatchDate", label: "Return dispatch date", type: "date", required: true, defaultValue: today }, { name: "returnReference", label: "Your return reference" }, { name: "reportedQuantity", label: `Quantity dispatched back (${line.unit})`, required: true }, { name: "notes", label: "Notes", type: "textarea" }]} label="Record return report" transform={values => ({ ...fixed, submittedByName: values.submittedByName, returnDispatchDate: values.returnDispatchDate, returnReference: values.returnReference, notes: values.notes, lines: [{ lineId: line.lineId, reportedQuantity: values.reportedQuantity }] })} /></details>}
      </>}
      {(line.reports ?? []).map(report => <article className="report" key={report.id}><h3>Return {report.returnReference || report.id.slice(0, 8)}</h3><p>{report.withdrawn ? "Withdrawn report" : `${report.quantity} ${line.unit} reported`} · {line.returnStates?.find(r => r.reportId === report.id)?.status.replaceAll("_", " ")}</p><p>Manufacturer recorded receipt: {line.returnStates?.find(r => r.reportId === report.id)?.allocated ?? "0"} {line.unit}</p>{c.allowedActions.includes("REPORT_RETURN") && !report.withdrawn && <details><summary>Correct or withdraw this report</summary><p>Withdrawal is unavailable while any physical receipt is allocated. Ask the manufacturer to review those receipts first.</p><MutationForm url={`${base}/report-lines/${report.id}/revisions`} fixed={{ ...fixed, previousRevisionId: report.revisionId }} fields={[representative, { name: "action", label: "Action", type: "select", options: [{ value: "CORRECTION", label: "Correct report" }, ...(line.returnStates?.find(r => r.reportId === report.id)?.allocated === "0" ? [{ value: "WITHDRAWAL", label: "Withdraw report" }] : [])] }, { name: "reportedQuantity", label: "Correct reported quantity (for correction)", defaultValue: report.quantity }, { name: "returnDispatchDate", label: "Return dispatch date", type: "date", required: true, defaultValue: report.returnDispatchDate }, { name: "returnReference", label: "Return reference", defaultValue: report.returnReference }, reason]} label="Append report revision" confirm="Record this reasoned correction or withdrawal? Previous statements remain in the submission history." transform={values => ({ ...fixed, ...values, previousRevisionId: report.revisionId, ...(values.action === "WITHDRAWAL" ? { reportedQuantity: undefined } : {}) })} /></details>}</article>)}
    </section>)}
    <section className="panel" id="submissions"><h2>Your submission history</h2><p>These references and statuses remain available after reloading this shared record.</p>{!c.submissions.length && <p>No submissions yet.</p>}{c.submissions.map((s, i) => <article className="history-note" id={`submission-${s.submissionId}`} key={`${s.submissionId}:${i}`}><strong>{s.kind.replaceAll("_", " ")} · {s.quantity} {c.lines.find(l => l.lineId === s.lineId)?.unit}</strong><p>{c.lines.find(l => l.lineId === s.lineId)?.materialName} · Actual date {dateLabel(s.eventDate)}</p><p>{s.submittedByName} · {s.revisionKind}</p><p>{s.reason}</p><small>Recorded {dateLabel(s.recordedAt, true)}</small><small>Reference: <a href={`#submission-${s.submissionId}`}>{s.submissionId}</a></small></article>)}</section>
  </>;
}
