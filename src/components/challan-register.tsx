"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { RegisterRow } from "@/modules/platform/queries";
import { dateLabel } from "./display";
import { Badge } from "./badge";
import { TableSkeleton } from "./presentation";
import { visualPercent } from "./visual-geometry";
export function ChallanTable({ rows, names }: { rows: RegisterRow[]; names: [string, string][] }) {
  const workshops = new Map(names);
  return rows.length ? <div className="table-wrap overscroll-x-contain" role="region" aria-label="Challan register" tabIndex={0}><table><caption className="sr-only">Dispatch records and independent material positions</caption><thead><tr><th scope="col">Reference / source</th><th scope="col">Workshop / dispatch</th><th scope="col">Material / physical balance</th><th scope="col">Acknowledgement</th><th scope="col">Lifecycle / review</th></tr></thead><tbody>{rows.map(c => <tr key={c._id}><td><Link href={`/challans/${c._id}`}>{c.reference || "Untitled draft"}</Link><small>{c.provenance === "MCP_DRAFT" ? "Claude via MCP" : "Manual"}</small></td><td>{c.workshopName || workshops.get(c.workshopId ?? "") || "Not selected"}<small>{dateLabel(c.dispatchDate)}</small></td><td>{!c.materials.length && "No materials yet"}{c.materials.map(l => <div key={l.lineId}>{l.name ?? "Unnamed material"}<small>{l.outstanding === null ? `${l.dispatched ?? "Unknown"} ${l.unit ?? ""} in draft` : `${l.outstanding} ${l.unit} outstanding; ${l.accepted} accepted / ${l.rejected} rejected returned`}</small>{l.outstanding !== null && l.dispatched && <div className="compact-progress" role="img" aria-label={`${l.outstanding} ${l.unit} outstanding of ${l.dispatched} dispatched`}><span style={{ width: `${100 - visualPercent(l.outstanding, l.dispatched)}%` }} /></div>}</div>)}</td><td>{c.materials.map(l => <div key={l.lineId}>{l.name ?? "Material"}: {l.acknowledged === null ? "Not yet acknowledged" : `${l.acknowledged} ${l.unit}`}</div>)}</td><td><Badge value={c.lifecycle} /><small>{c.openDiscrepancyCount} unresolved differences</small>{c.expectedReturnDate && <small>Expected {dateLabel(c.expectedReturnDate)}</small>}<small>Statutory: {c.lifecycle === "DRAFT" ? "Awaiting confirmation" : c.materials.some(l => l.deadlines.some(d => d.kind === "STATUTORY" && d.monitoringState === "REQUIRES_REVIEW")) ? "Requires review" : c.materials.every(l => l.category === "EXEMPT") ? "Not applicable" : "Assessed — open record"}</small></td></tr>)}</tbody></table></div> : <div className="empty"><h3>No matching challans</h3><p>Create a draft or select another lifecycle.</p><Link href="/challans/new" className="button primary">Create challan</Link></div>;
}
export function ChallanRegister({ names, workshopId }: { names: [string, string][]; workshopId?: string }) { const query = useSearchParams(); return <RegisterRows key={query.toString()} names={names} workshopId={workshopId} />; }
function RegisterRows({ names, workshopId }: { names: [string, string][]; workshopId?: string }) {
  const search = useSearchParams();
  const [lifecycle, setLifecycle] = useState(search.get("lifecycle") ?? ""), [cursors, setCursors] = useState<(string | null)[]>([null]), [page, setPage] = useState(0), [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ loading: boolean; error: boolean; rows: RegisterRow[]; next: string | null }>({ loading: true, error: false, rows: [], next: null });
  const cursor = cursors[page];
  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ limit: "25", ...(workshopId || search.get("workshopId") ? { workshopId: workshopId || search.get("workshopId")! } : {}), ...(lifecycle ? { lifecycle } : {}), ...(cursor ? { cursor } : {}) });
    void fetch(`/api/v1/challans?${query}`, { signal: abort.signal, cache: "no-store" }).then(async r => { if (!r.ok) throw new Error(); const result = await r.json(); if (!abort.signal.aborted) setState({ loading: false, error: false, rows: result.data, next: result.meta.nextCursor }); }).catch(() => { if (!abort.signal.aborted) setState({ loading: false, error: true, rows: [], next: null }); });
    return () => abort.abort();
  }, [lifecycle, cursor, retry, search, workshopId]);
  const loading = () => setState({ loading: true, error: false, rows: [], next: null });
  return <><label className="list-filter">Lifecycle<select aria-label="Lifecycle" value={lifecycle} onChange={e => { loading(); setLifecycle(e.target.value); setCursors([null]); setPage(0); }}><option value="">All challans</option>{["DRAFT", "ACTIVE", "CLOSED", "CANCELLED"].map(s => <option key={s} value={s}>{s}</option>)}</select></label>
    {state.loading ? <TableSkeleton label="Loading challans…" /> : state.error ? <div role="alert" className="notice error">Unable to load challans. <button onClick={() => { loading(); setRetry(r => r + 1); }}>Try again</button></div> : <ChallanTable rows={state.rows} names={names} />}
    <nav className="pagination" aria-label="Challan pages"><button disabled={state.loading || page === 0} onClick={() => { loading(); setPage(p => p - 1); }}>Previous page</button><span aria-live="polite">Page {page + 1}</span><button disabled={state.loading || !state.next} onClick={() => { loading(); setCursors(c => [...c.slice(0, page + 1), state.next]); setPage(p => p + 1); }}>Next page</button></nav></>;
}
