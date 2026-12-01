import Link from "next/link";
import type { dashboardSummary, workshopSummaries } from "@/modules/platform/queries";
import { rupees } from "./workspace-shell";
import { dateLabel } from "./display";
import { MaterialRegister } from "./reporting-lists";
export function DashboardReports({ summary, workshops }: { summary: Awaited<ReturnType<typeof dashboardSummary>>; workshops: Awaited<ReturnType<typeof workshopSummaries>> }) {
  const current = summary.currentReconciliation;
  const rate = (matched: number, total: number) => total ? `${matched} / ${total} (${(matched / total * 100).toFixed(1)}%)` : "No subjects yet";
  return <>
    <section className="panel" id="pending"><h2>Pending actions</h2><p><Link href="/dashboard?queue=RETURN_RECEIPT#pending">{summary.pendingReceiptLineCount} lines awaiting receipt</Link> · <Link href="/dashboard?queue=UNMATCHED_RECEIPT#pending">{summary.unmatchedReceiptLineCount} lines with unmatched receipts</Link> · <Link href="/dashboard?queue=ACKNOWLEDGEMENT#pending">{summary.missingAcknowledgementCount} lines awaiting independent acknowledgement</Link></p><MaterialRegister pending /></section>
    <section className="panel"><h2>Deadline monitoring</h2><p>Operational and statutory assessments are separate obligations; counts can include both on one material line.</p><div className="context-row">{summary.deadlineCounts.map(row => <Link key={row._id} href={`/deadlines?status=${row._id}`}>{row._id.replaceAll("_", " ")}: {row.count}</Link>)}</div><Link href="/deadlines">View all assessments and retained late history</Link></section>
    <section className="panel"><h2>Current reconciliation</h2><dl><dt>Independent acknowledgements matched</dt><dd>{rate(current.matchedAcknowledgements, current.acknowledgementSubjects)}</dd><dt>Nonwithdrawn return reports matched</dt><dd>{rate(current.matchedReturns, current.returnSubjects)}</dd></dl><p>Includes active and closed challans. A changed/reopened subject affects the current ratio; earlier first-match milestones remain historical evidence.</p><h3>First matches in {summary.monthly.month}</h3>{summary.monthly.milestones.length ? <ul>{summary.monthly.milestones.map(row => <li key={row._id}>{row._id.replaceAll("_", " ")}: {row.count}</li>)}</ul> : <p>No first matches recorded this month.</p>}</section>
    <section className="panel"><h2>Workshop positions</h2><p>Preview of up to 10 workshops. Monetary values can be combined; material quantities and units remain separate.</p>{workshops.map(w => <p key={w._id}><Link href={`/workshops/${w._id}`}>{w.name}</Link> · {w.activeChallanCount} active challans · {rupees(w.knownOutstandingValue)} known outstanding · {w.unvaluedLineCount} unvalued lines · {w.openDiscrepancyCount} unresolved differences</p>)}<Link href="/workshops">Open paginated workshop directory</Link></section>
    <section className="panel"><h2>Recent consequential activity</h2>{summary.recentActivity.length ? <ul>{summary.recentActivity.map((row, index) => <li key={`${row.recordedAt}:${index}`}><Link href={row.appUrl}>{row.action.replaceAll("_", " ")}</Link> · {dateLabel(row.recordedAt, true)}</li>)}</ul> : <p>No activity recorded.</p>}</section>
  </>;
}
