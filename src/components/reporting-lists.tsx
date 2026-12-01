"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Badge } from "./badge";
import { TableSkeleton } from "./presentation";
import { dateLabel, rupees } from "./display";
import type { discrepancyRows, workshopSummaries, deadlineRows, outstanding } from "@/modules/platform/queries";

function useList<T>(route: string, filterKey = "status", initialKey = filterKey) {
  const search = useSearchParams();
  const [status, setStatus] = useState(search.get(initialKey) ?? ""), [cursors, setCursors] = useState<(string | null)[]>([null]), [index, setIndex] = useState(0), [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ rows: T[]; loading: boolean; error: boolean; next: string | null }>({ rows: [], loading: true, error: false, next: null });
  const params = new URLSearchParams({ limit: "25", ...(status ? { [filterKey]: status } : {}), ...(cursors[index] ? { cursor: cursors[index]! } : {}), ...(search.get("workshopId") ? { workshopId: search.get("workshopId")! } : {}) }).toString();
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/v1/${route}?${params}`, { signal: controller.signal, cache: "no-store" }).then(async response => { if (!response.ok) throw new Error(); const payload = await response.json(); if (!controller.signal.aborted) setState({ rows: payload.data, loading: false, error: false, next: payload.meta.nextCursor }); }).catch(() => { if (!controller.signal.aborted) setState({ rows: [], loading: false, error: true, next: null }); });
    return () => controller.abort();
  }, [route, params, retry]);
  const loading = () => setState(s => ({ ...s, loading: true, error: false }));
  return { ...state, filter(options: string[], label = "Status") { return <label>{label}<select aria-label={`${label} filter`} value={status} onChange={event => { loading(); setStatus(event.target.value); setCursors([null]); setIndex(0); }}><option value="">All {label.toLowerCase()}s</option>{options.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select></label>; }, feedback: state.loading ? <TableSkeleton /> : state.error ? <p role="alert">Unable to load records. <button onClick={() => { loading(); setRetry(r => r + 1); }}>Try again</button></p> : !state.rows.length ? <p className="empty">No matching records.</p> : null, controls: <nav className="pagination" aria-label="Record pages"><button disabled={state.loading || index === 0} onClick={() => { loading(); setIndex(i => i - 1); }}>Previous page</button><span aria-live="polite">Page {index + 1}</span><button disabled={state.loading || !state.next} onClick={() => { loading(); setCursors(c => [...c.slice(0, index + 1), state.next]); setIndex(i => i + 1); }}>Next page</button></nav> };
}
export function DiscrepancyRegister() { const query = useSearchParams(); return <DiscrepancyRegisterRows key={query.toString()} />; }
function DiscrepancyRegisterRows() {
  const list = useList<Awaited<ReturnType<typeof discrepancyRows>>[number]>("discrepancies");
  return <>{list.filter(["OPEN", "UNDER_REVIEW", "EXPLAINED", "RECONCILED", "REOPENED"])}{list.feedback}{!list.loading && !list.error && list.rows.length > 0 && <div className="table-wrap"><table><thead><tr><th>Challan / workshop</th><th>Material / dates</th><th>Type / difference</th><th>Estimated value</th><th>State / condition</th></tr></thead><tbody>{list.rows.map(d => <tr key={d._id}><td><Link href={`/challans/${d.challanId}#discrepancy-${d._id}`}>{d.reference}</Link><small><Link href={d.related.workshopUrl}>{d.workshopName}</Link></small></td><td>{d.materialName}<small>Dispatch {dateLabel(d.dispatchDate)}</small><small>Opened {dateLabel(d.createdAt)} · Updated {dateLabel(d.updatedAt)}</small></td><td>{d.family.replaceAll("_", " ")}<small>{d.quantity} {d.unit}</small></td><td>{rupees(d.estimatedValue)}</td><td><Badge value={d.status} /><small>{d.condition.replaceAll("_", " ")}</small></td></tr>)}</tbody></table></div>}{list.controls}</>;
}
export function DeadlineRegister() { const query = useSearchParams(); return <DeadlineRegisterRows key={query.toString()} />; }
function DeadlineRegisterRows() {
  const list = useList<ReturnType<typeof deadlineRows>[number]>("deadlines");
  return <>{list.filter(["ON_TRACK", "APPROACHING", "ATTENTION", "URGENT", "OVERDUE", "FULFILLED", "REQUIRES_REVIEW", "NOT_APPLICABLE"])}{list.feedback}{!list.loading && !list.error && list.rows.length > 0 && <div className="table-wrap"><table><thead><tr><th>Challan / material</th><th>Kind</th><th>Due date / basis</th><th>Status / history</th></tr></thead><tbody>{list.rows.map(d => <tr key={`${d.lineId}:${d.kind}`}><td><Link href={`/challans/${d.challanId}#deadlines`}>{d.reference}</Link><small>{d.materialName}</small></td><td>{d.kind}</td><td>{dateLabel(d.dueDate)}<small>{d.basis.replaceAll("_", " ")}: {dateLabel(d.basisDate)}</small><small>{d.remainingDays ?? "Unknown"} days remaining · {d.policyVersion}</small></td><td><Badge value={d.monitoringState} />{d.historicalLate && <small>Historical lateness retained</small>}{d.reviewReason && <small>{d.reviewReason}</small>}</td></tr>)}</tbody></table></div>}{list.controls}</>;
}
export function WorkshopDirectory() { const query = useSearchParams(); return <WorkshopDirectoryRows key={query.toString()} />; }
function WorkshopDirectoryRows() {
  const list = useList<Awaited<ReturnType<typeof workshopSummaries>>[number]>("workshops");
  return <>{list.filter(["ACTIVE", "INACTIVE"])}{list.feedback}{!list.loading && !list.error && list.rows.length > 0 && <div className="table-wrap"><table><thead><tr><th>Workshop</th><th>Processing / status</th><th>Active challans</th><th>Known outstanding value</th><th>Conflicts</th></tr></thead><tbody>{list.rows.map(w => <tr key={w._id}><td><Link href={`/workshops/${w._id}`}>{w.name}</Link></td><td>{w.processingType}<small><Badge value={w.status} /></small></td><td><Link href={`/challans?workshopId=${w._id}&lifecycle=ACTIVE`}>{w.activeChallanCount}</Link></td><td>{rupees(w.knownOutstandingValue)}<small>{w.unvaluedLineCount} unvalued material lines</small></td><td><Link href={`/discrepancies?workshopId=${w._id}`}>{w.openDiscrepancyCount}</Link></td></tr>)}</tbody></table></div>}{list.controls}</>;
}

export function MaterialRegister({ pending = false }: { pending?: boolean }) { const query = useSearchParams(); return <MaterialRows key={query.toString()} pending={pending} />; }
function MaterialRows({ pending }: { pending: boolean }) {
  const list = useList<Awaited<ReturnType<typeof outstanding>>[number]>(pending ? "pending-actions" : "outstanding-materials", "type", "queue");
  return <>{pending && list.filter(["ACKNOWLEDGEMENT", "RETURN_RECEIPT", "UNMATCHED_RECEIPT"], "Action")}{list.feedback}{!list.loading && !list.error && list.rows.length > 0 && <div className="table-wrap"><table><thead><tr><th>Challan / material</th><th>Workshop</th><th>Physical outstanding</th><th>Independent evidence</th><th>Pending action</th></tr></thead><tbody>{list.rows.map(r => <tr key={r.lineId}><td><Link href={`/challans/${r.challanId}#operations`}>{r.reference}</Link><small>{r.materialName}</small></td><td><Link href={`/workshops/${r.workshopId}`}>{r.workshopName}</Link></td><td>{r.outstanding} {r.unit}<small>{rupees(r.outstandingValue)}</small></td><td>Acknowledged: {r.acknowledged ?? "Unknown"}<small>Workshop remaining: {r.workshopRemaining ?? "Unknown"} {r.unit}</small></td><td>{r.acknowledged === null && <small>Awaiting acknowledgement</small>}<small>Pending receipt: {r.pending} {r.unit}</small><small>Unmatched receipt: {r.unmatched} {r.unit}</small></td></tr>)}</tbody></table></div>}{list.controls}</>;
}
