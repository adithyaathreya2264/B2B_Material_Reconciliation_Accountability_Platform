import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { manufacturer, platform } from "@/infrastructure/auth";
import { AppError } from "@/modules/platform/errors";
import { ConfigurationError } from "@/infrastructure/config";
import { WorkspaceShell, PageHead, Badge, rupees } from "@/components/workspace-shell";
import { ChallanEditor } from "@/components/challan-editor";
import { ChallanOperations } from "@/components/challan-operations";
import { ProfileForm, WorkshopForm } from "@/components/business-forms";
import { MutationForm } from "@/components/forms";
import { challanDetail, challanRegister, deadlineRows, outstanding } from "@/modules/platform/queries";
import { businessToday, id } from "@/modules/platform/validation";
import { ChallanRegister, ChallanTable } from "@/components/challan-register";
import { ChallanHistory } from "@/components/challan-history";
import { dateLabel } from "@/components/display";
import { knownValuation } from "@/modules/materials/domain/decimal";
export const dynamic = "force-dynamic";
export default async function WorkspacePage({ params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path;
  if (!["dashboard", "challans", "workshops", "discrepancies", "deadlines", "settings"].includes(path[0])) notFound();
  let actor;
  try { actor = await manufacturer(true); }
  catch (error) {
    if (error instanceof AppError && error.status === 401) redirect("/sign-in");
    if (error instanceof ConfigurationError) return <main id="main" className="auth-page"><section className="panel"><h1>Database setup required</h1><p>Use a restricted app_runtime Atlas user with readWrite access to reconciliation_app. Add its connection string to MONGODB_URI in .env.local, then restart the local server.</p><p>The administrative connection is separated in .env.migration.local.</p></section></main>;
    throw error;
  }
  if (!actor) redirect("/onboarding");
  const service = await platform();
  const data = await service.read(actor, async repo => {
    const organization = await repo.one("organizations", { _id: actor.orgId });
    const workshops = await repo.find("workshops");
    const challans = await challanRegister(repo);
    const discrepancies = await repo.find("discrepancies");
    const balances = await outstanding(repo);
    return { organization, workshops, challans, discrepancies, balances };
  });
  const names = new Map(data.workshops.map(w => [w._id, w.name]));
  let content: React.ReactNode;
  if (path[0] === "dashboard" && path.length === 1) {
    const valuation = knownValuation(data.balances), unknown = valuation.unvaluedLineCount;
    const value = valuation.knownOutstandingValue;
    const open = data.discrepancies.filter(d => d.condition !== "CLEARED");
    content = <><PageHead title="Overview" description="Your confirmed material position and the actions that need attention." action={<Link className="button primary" href="/challans/new">+ New challan</Link>} /><div className="stats"><article><span>Known outstanding value</span><strong>{rupees(value)}</strong><small>{unknown ? `${unknown} material lines have unknown value` : "All outstanding material lines valued"}</small></article><article><span>Active challans</span><strong>{data.challans.filter(c => c.lifecycle === "ACTIVE").length}</strong><small>Confirmed dispatch obligations</small></article><article><span>Unresolved discrepancies</span><strong>{open.length}</strong><small>Includes explained differences</small></article><article><span>Awaiting acknowledgement</span><strong>{data.balances.filter(r => r.acknowledged === null).length}</strong><small>Material lines with unknown workshop count</small></article></div><section className="panel"><h2>Material outstanding</h2><p>Each material and unit is shown separately. Disputed quantities are part of the outstanding balance.</p>{data.balances.length ? <div className="table-wrap"><table><thead><tr><th>Challan / Material</th><th>Workshop</th><th>Outstanding</th><th>Workshop remaining</th><th>Known value</th></tr></thead><tbody>{data.balances.map(r => <tr key={r.lineId}><td><Link href={`/challans/${r.challanId}`}>{r.reference}</Link><small>{r.materialName}</small></td><td>{r.workshopName}</td><td>{r.outstanding} {r.unit}</td><td>{r.workshopRemaining ?? "Unknown"} {r.workshopRemaining !== null ? r.unit : ""}</td><td>{rupees(r.outstandingValue)}</td></tr>)}</tbody></table></div> : <div className="empty">No confirmed outstanding material.</div>}</section><section className="panel"><div className="section-head"><h2>Challans</h2><Link href="/challans">View all</Link></div><ChallanTable rows={data.challans.slice(-10).reverse()} names={[...names]} /></section></>;
  } else if (path[0] === "challans") {
    if (path.length === 1) content = <><PageHead title="Challans" description="Drafts and confirmed dispatches. Every material line maintains its own balance." action={<Link className="button primary" href="/challans/new">+ New challan</Link>} /><section className="panel"><ChallanRegister names={[...names]} /></section></>;
    else if (path.length === 2 && path[1] === "new") content = <><Link className="breadcrumb" href="/challans">Challans</Link><PageHead title="New challan" description="Enter the details you know. Incomplete information can remain in a draft." /><ChallanEditor workshops={data.workshops} today={businessToday()} /></>;
    else if (path.length === 2 || path.length === 3 && path[2] === "edit") {
      if (!id.safeParse(path[1]).success) notFound();
      const c = await service.read(actor, repo => challanDetail(repo, path[1]));
      if (path.length === 3) {
        if (c.lifecycle !== "DRAFT") redirect(`/challans/${c.challanId}`);
        content = <><PageHead title={`Edit ${c.reference || "draft"}`} /><ChallanEditor detail={c} workshops={data.workshops} today={businessToday()} /></>;
      } else content = <><Link className="breadcrumb" href="/challans">Challans</Link><PageHead title={c.reference || "Untitled draft"} description={`${c.workshopName} · Dispatch ${dateLabel(c.dispatchDate)} · Revision ${c.revision}`} /><div className="context-row"><Badge value={c.lifecycle} /><span>{c.provenance === "MCP_DRAFT" ? "Created through Claude / MCP" : "Created manually"}</span><span>Expected return: {dateLabel(c.expectedReturnDate)}</span><span>Statutory assessment: {c.lines.length && c.lines.every(l => l.category === "EXEMPT") ? "Not applicable" : "Requires review"}</span></div>
        <nav className="detail-nav" aria-label="Challan sections"><a href="#positions">Material positions</a><a href="#operations">Returns and corrections</a><a href="#discrepancies">Discrepancies</a><a href="#timeline">History</a></nav><div id="positions">{c.lines.map(line => <section className="panel" key={line.lineId}><h2>{line.materialName || "Unnamed material"} <span className="muted">{line.unit}</span></h2>{line.position ? <><div className="comparison"><div><h3>Manufacturer-confirmed</h3><dl><dt>Dispatched</dt><dd>{line.position.dispatched}</dd><dt>Accepted returns</dt><dd>{line.position.accepted}</dd><dt>Physically returned rejects</dt><dd>{line.position.rejected}</dd><dt>Outstanding</dt><dd className="emphasis">{line.position.outstanding} {line.unit}</dd></dl></div><div><h3>Workshop-reported</h3><dl><dt>Acknowledged</dt><dd>{line.position.acknowledged ?? "Unknown"}</dd><dt>Reported returns</dt><dd>{line.position.claimed}</dd><dt>Reported remaining</dt><dd>{line.position.workshopRemaining ?? "Unknown"}</dd><dt>Position</dt><dd><Badge value={line.position.workshopPositionState} /></dd></dl></div></div><div className="value-row"><span>Known outstanding value: <strong>{rupees(line.position.outstandingValue)}</strong></span><span>Pending receipt: {line.position.pending} {line.unit}</span></div>{line.position.returnStates.map(r => <p key={r.reportId}><Badge value={r.status} /> {r.reported} reported / {r.allocated} received · Difference {r.difference} {line.unit}</p>)}</> : <p>Draft quantity: {line.quantity ?? "Unknown"} {line.unit}. No confirmed ledger effect.</p>}</section>)}</div>
        <div id="operations"><ChallanOperations detail={c} today={businessToday()} /></div><ChallanHistory detail={c} /></>;
    } else notFound();
  } else if (path[0] === "workshops") {
    if (path.length === 1) content = <><PageHead title="Workshops" description="Your external processing partners and their material obligations." /><section className="panel"><h2>Directory</h2>{!data.workshops.length ? <p className="empty">No workshops yet. Register a processing partner below.</p> : <div className="table-wrap"><table><thead><tr><th>Workshop</th><th>Processing</th><th>Status</th><th>Active challans</th><th>Known outstanding value</th><th>Conflicts</th></tr></thead><tbody>{data.workshops.map(w => <tr key={w._id}><td><Link href={`/workshops/${w._id}`}>{w.name}</Link></td><td>{w.processingType}</td><td><Badge value={w.status} /></td><td>{data.challans.filter(c => c.workshopId === w._id && c.lifecycle === "ACTIVE").length}</td><td>{rupees(knownValuation(data.balances.filter(p => p.workshopId === w._id)).knownOutstandingValue)}<small>{knownValuation(data.balances.filter(p => p.workshopId === w._id)).unvaluedLineCount} unvalued material lines</small></td><td>{data.discrepancies.filter(d => d.workshopId === w._id && d.condition !== "CLEARED").length}</td></tr>)}</tbody></table></div>}</section><section className="panel"><h2>Register workshop</h2><WorkshopForm /></section></>;
    else if (path.length === 2) {
      const workshop = data.workshops.find(w => w._id === path[1]); if (!workshop) notFound();
      content = <><PageHead title={workshop.name} description={workshop.processingType} /><section className="panel"><Badge value={workshop.status} /><h2>Workshop information</h2><WorkshopForm initial={workshop} /><details><summary>{workshop.status === "ACTIVE" ? "Archive workshop" : "Reactivate workshop"}</summary><p>Archived workshops cannot receive new confirmed dispatches. Existing returns and all history remain available.</p><MutationForm url={`/api/v1/workshops/${workshop._id}/status`} fixed={{ status: workshop.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" }} label={workshop.status === "ACTIVE" ? "Archive workshop" : "Reactivate workshop"} confirm="Change workshop status? Existing records will be retained." /></details></section><section className="panel"><h2>Linked challans</h2><ChallanTable rows={data.challans.filter(c => c.workshopId === workshop._id)} names={[...names]} /></section></>;
    } else notFound();
  } else if (path[0] === "discrepancies" && path.length === 1) content = <><PageHead title="Discrepancies" description="Independent transaction differences and their investigation history. Exposures may overlap and are not added together." /><section className="panel">{!data.discrepancies.length ? <p className="empty">No discrepancies recorded.</p> : <div className="table-wrap"><table><thead><tr><th>Challan</th><th>Type</th><th>Difference</th><th>Estimated value</th><th>State</th><th>Condition</th></tr></thead><tbody>{data.discrepancies.map(d => <tr key={d._id}><td><Link href={`/challans/${d.challanId}#discrepancy-${d._id}`}>{data.challans.find(c => c._id === d.challanId)?.reference}</Link></td><td>{d.family.replaceAll("_", " ")}</td><td>{d.quantity} {data.challans.flatMap(c => c.materials).find(l => l.lineId === d.lineId)?.unit}</td><td>{rupees(d.estimatedValue)}</td><td><Badge value={d.status} /></td><td>{d.condition.replaceAll("_", " ")}</td></tr>)}</tbody></table></div>}</section></>;
  else if (path[0] === "deadlines" && path.length === 1) {
    const rows = await service.read(actor, async repo => { const rows = []; for (const c of data.challans.filter(c => c.lifecycle === "ACTIVE")) rows.push(...deadlineRows(c, await repo.find("challan_lines", { challanId: c._id }))); return rows; });
    content = <><PageHead title="Deadlines" description="Operational return targets and statutory assessment are tracked separately." /><p className="notice">Statutory calculations are awaiting verified policy. Unverified cases require review; no legal due date is inferred.</p><section className="panel">{!rows.length ? <p className="empty">No active material deadlines.</p> : <div className="table-wrap"><table><thead><tr><th>Challan / material</th><th>Kind</th><th>Due date</th><th>Status</th></tr></thead><tbody>{rows.map(r => <tr key={`${r.lineId}:${r.kind}`}><td><Link href={`/challans/${r.challanId}`}>{r.reference}</Link><small>{r.materialName}</small></td><td>{r.kind}</td><td>{r.dueDate ? dateLabel(r.dueDate) : "Unassessed"}</td><td><Badge value={r.monitoringState} /></td></tr>)}</tbody></table></div>}</section></>;
  } else if (path[0] === "settings" && (path.length === 1 || path[1] === "integrations" && path.length === 2)) content = <><PageHead title="Settings" description="Organization details and external Claude connection." /><section className="panel"><h2>Organization</h2><ProfileForm initial={data.organization ?? undefined} /></section><section className="panel"><h2>Claude / MCP</h2><Badge value="LOCAL_PROBE_ONLY" /><p>Resource URL: <code>{process.env.MCP_RESOURCE_URL}</code></p><p>The authenticated connectivity probe is available locally. Business tools remain disabled until OAuth grant binding, revocation and reconnect are verified. Remote Claude testing follows the later HTTPS deployment.</p><p>Documents you upload to Claude are processed by your external AI provider. This application runs deterministic reconciliation and contains no embedded AI inference.</p></section></>;
  else notFound();
  return <WorkspaceShell organization={data.organization?.name ?? "Manufacturer"} active={path[0]}>{content}</WorkspaceShell>;
}
