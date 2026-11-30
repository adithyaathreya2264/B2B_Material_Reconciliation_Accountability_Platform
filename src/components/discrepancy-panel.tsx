"use client";
import type { ChallanDetail } from "@/modules/platform/queries";
import { MutationForm } from "./forms";
import { dateLabel, rupees } from "./display";
export function DiscrepancyPanel({ detail: c }: { detail: ChallanDetail }) {
  return <section className="panel" id="discrepancies"><h2>Discrepancies</h2><p>Explaining a difference retains its unresolved quantity. Valid evidence changes determine reconciliation.</p>{!c.discrepancies.length && <p className="empty">No recorded discrepancies.</p>}{c.discrepancies.map(d => {
    const line = c.lines.find(l => l.lineId === d.lineId), events = c.discrepancyEvents.filter(e => e.discrepancyId === d._id).sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());
    return <details key={d._id} id={`discrepancy-${d._id}`}><summary>{line?.materialName} · {d.family.replaceAll("_", " ")} · {d.quantity} {line?.unit} · {d.status.replaceAll("_", " ")}</summary><p>Condition: {d.condition.replaceAll("_", " ")}. Estimated exposure: {rupees(d.estimatedValue)}. Exposures may overlap the outstanding balance.</p>
      <div className="comparison"><div><h3>Manufacturer evidence</h3><p>Dispatched {line?.position?.dispatched} {line?.unit}. Physically accepted {line?.position?.accepted}; rejected returned {line?.position?.rejected}. Outstanding {line?.position?.outstanding}.</p></div><div><h3>Workshop evidence</h3><p>Acknowledged {line?.position?.acknowledged ?? "Unknown"}. Reports total {line?.position?.claimed} {line?.unit}.</p>{line?.position?.returnStates.map(r => <p key={r.reportId}>Report {r.reportId.slice(0, 8)}: {r.reported} reported / {r.allocated} received. {r.status.replaceAll("_", " ")}.</p>)}</div></div>
      <MutationForm url={`/api/v1/discrepancies/${d._id}/actions`} fixed={{ expectedRevision: c.revision }} fields={[{ name: "action", label: "Action", type: "select", options: (d.condition === "CLEARED" || c.lifecycle === "CLOSED" ? ["ADD_NOTE"] : ["ADD_NOTE", "START_REVIEW", "EXPLAIN"]).map(value => ({ value, label: value.replaceAll("_", " ") })) }, { name: "note", label: "Investigation note", type: "textarea", required: true }]} label="Record investigation action" confirm="Record this attributable investigation action? Explaining a difference does not change physical balances or mark it mutually reconciled." />
      <h3>Investigation and resolution history</h3>{events.map(e => <article key={e._id} className="history-note"><strong>{e.status.replaceAll("_", " ")}</strong><p>{e.note}</p><small>{dateLabel(e.recordedAt, true)} · {e.actorKind} · {e.actorId.slice(0, 8)}</small>{e.evidence && <details><summary>Recorded evidence snapshot</summary><EvidenceFields value={e.evidence} /></details>}</article>)}
    </details>;
  })}</section>;
}
function EvidenceFields({ value }: { value: Record<string, unknown> }) {
  return <dl className="evidence-fields">{Object.entries(value).filter(([key]) => !key.toLowerCase().includes("hash")).map(([key, v]) => <div className="review-field" key={key}><dt>{key.replaceAll(/([A-Z])/g, " $1").replaceAll("_", " ")}</dt><dd>{v === null ? "Unknown" : typeof v === "object" ? <EvidenceFields value={v as Record<string, unknown>} /> : String(v)}</dd></div>)}</dl>;
}
