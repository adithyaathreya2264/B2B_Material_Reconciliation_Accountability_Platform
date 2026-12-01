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
import { challanDetail, challanRegister, outstanding, dashboardSummary, workshopSummaries } from "@/modules/platform/queries";
import { businessToday, id } from "@/modules/platform/validation";
import { ChallanRegister, ChallanTable } from "@/components/challan-register";
import { ChallanHistory } from "@/components/challan-history";
import { dateLabel } from "@/components/display";
import { DiscrepancyRegister, DeadlineRegister, WorkshopDirectory, MaterialRegister } from "@/components/reporting-lists";
import { CopyText } from "@/components/copy-text";
import { DashboardReports } from "@/components/dashboard-reports";
import { OverviewVisuals } from "@/components/overview-visuals";
import { MaterialDistribution } from "@/components/material-distribution";
import { StableValue } from "@/components/presentation";
export const dynamic = "force-dynamic";
export default async function WorkspacePage({ params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path;
  if (!["dashboard", "challans", "workshops", "discrepancies", "deadlines", "settings", "outstanding-materials"].includes(path[0])) notFound();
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
    const workshop = path[0] === "workshops" && path.length === 2 && id.safeParse(path[1]).success ? await repo.one("workshops", { _id: path[1] }) : null;
    const workshops = workshop ? [workshop] : [];
    const challans = path[0] === "dashboard" ? await challanRegister(repo, { limit: 10 }) : [];
    const balances = path[0] === "dashboard" ? await outstanding(repo, { limit: 25 }) : [];
    const summary = path[0] === "dashboard" ? await dashboardSummary(repo) : null;
    const workshopPositions = path[0] === "dashboard" ? await workshopSummaries(repo, { limit: 10 }) : [];
    const mcp = path[0] === "settings" ? await repo.find("mcp_grants", { userId: actor.userId }) : [];
    return { organization, workshops, challans, balances, summary, workshopPositions, mcp };
  });
  const names = new Map(data.workshops.map(w => [w._id, w.name]));
  let content: React.ReactNode;
  if (path[0] === "dashboard" && path.length === 1) {
    const valuation = data.summary!, unknown = valuation.unvaluedLineCount;
    const value = valuation.knownOutstandingValue;
    const openCount = data.summary!.counts.discrepancies.reduce((sum, row) => sum + row.count, 0);
    content = <><PageHead title="Overview" description="Your confirmed material position and the actions that need attention." action={<Link className="button primary" href="/challans/new">+ New challan</Link>} /><div className="stats"><article><span>Known outstanding value</span><strong><StableValue value={rupees(value)} /></strong><small>{unknown ? `${unknown} material lines have unknown value` : "All outstanding material lines valued"}</small></article><article><span>Active challans</span><strong><Link href="/challans?lifecycle=ACTIVE">{data.summary!.counts.challans.find(c => c._id === "ACTIVE")?.count ?? 0}</Link></strong><small>Confirmed dispatch obligations</small></article><article><span>Unresolved discrepancies</span><strong><Link href="/discrepancies">{openCount}</Link></strong><small>Includes explained differences</small></article><article><span>Awaiting acknowledgement</span><strong><Link href="/dashboard?queue=ACKNOWLEDGEMENT#pending">{data.summary!.missingAcknowledgementCount}</Link></strong><small>Material lines with unknown workshop count</small></article></div><OverviewVisuals summary={data.summary!} workshops={data.workshopPositions} /><section className="panel"><h2>Material outstanding</h2><Link href="/outstanding-materials">View all outstanding materials</Link><p>Preview of up to 25 material lines. Each material and unit is shown separately. Disputed quantities are part of the outstanding balance.</p>{data.balances.length ? <div className="table-wrap"><table><thead><tr><th>Challan / Material</th><th>Workshop</th><th>Outstanding</th><th>Workshop remaining</th><th>Known value</th></tr></thead><tbody>{data.balances.map(r => <tr key={r.lineId}><td><Link href={`/challans/${r.challanId}`}>{r.reference}</Link><small>{r.materialName}</small></td><td>{r.workshopName}</td><td>{r.outstanding} {r.unit}</td><td>{r.workshopRemaining ?? "Unknown"} {r.workshopRemaining !== null ? r.unit : ""}</td><td>{rupees(r.outstandingValue)}</td></tr>)}</tbody></table></div> : <div className="empty">No confirmed outstanding material.</div>}</section><section className="panel"><div className="section-head"><h2>Challans</h2><Link href="/challans">View all</Link></div><ChallanTable rows={data.challans} names={[...names]} /></section><DashboardReports summary={data.summary!} workshops={data.workshopPositions} /></>;
  } else if (path[0] === "outstanding-materials" && path.length === 1) content = <><PageHead title="Outstanding materials" description="Confirmed physical balances, with independent workshop statements shown separately." /><section className="panel"><MaterialRegister /></section></>;
  else if (path[0] === "challans") {
    if (path.length === 1) content = <><PageHead title="Challans" description="Drafts and confirmed dispatches. Every material line maintains its own balance." action={<Link className="button primary" href="/challans/new">+ New challan</Link>} /><section className="panel"><ChallanRegister names={[...names]} /></section></>;
    else if (path.length === 2 && path[1] === "new") content = <><Link className="breadcrumb" href="/challans">Challans</Link><PageHead title="New challan" description="Enter the details you know. Incomplete information can remain in a draft." /><ChallanEditor workshops={data.workshops} today={businessToday()} /></>;
    else if (path.length === 2 || path.length === 3 && path[2] === "edit") {
      if (!id.safeParse(path[1]).success) notFound();
      const c = await service.read(actor, repo => challanDetail(repo, path[1]));
      if (path.length === 3) {
        if (c.lifecycle !== "DRAFT") redirect(`/challans/${c.challanId}`);
        content = <><PageHead title={`Edit ${c.reference || "draft"}`} /><ChallanEditor detail={c} workshops={data.workshops} today={businessToday()} /></>;
      } else content = <><Link className="breadcrumb" href="/challans">Challans</Link><PageHead title={c.reference || "Untitled draft"} description={`${c.workshopName} · Dispatch ${dateLabel(c.dispatchDate)} · Revision ${c.revision}`} /><div className="context-row"><Badge value={c.lifecycle} /><span>{c.provenance === "MCP_DRAFT" ? "Created through Claude / MCP" : "Created manually"}</span><span>Expected return: {dateLabel(c.expectedReturnDate)}</span><span>Statutory assessment: {c.deadlines.some(d => d.kind === "STATUTORY" && d.monitoringState === "REQUIRES_REVIEW") ? "Requires review" : c.deadlines.some(d => d.kind === "STATUTORY" && d.applicability === "APPLICABLE") ? "Assessed — see deadlines" : "Not applicable"}</span></div>
        <nav className="detail-nav" aria-label="Challan sections"><a href="#positions">Material positions</a><a href="#operations">Returns and corrections</a><a href="#discrepancies">Discrepancies</a><a href="#deadlines">Deadlines</a><a href="#timeline">History</a></nav><div id="positions">{c.lines.map(line => <section className="panel" key={line.lineId}><h2>{line.materialName || "Unnamed material"} <span className="muted">{line.unit}</span></h2>{line.position ? <><MaterialDistribution dispatched={line.position.dispatched} accepted={line.position.accepted} rejected={line.position.rejected} outstanding={line.position.outstanding} acknowledged={line.position.acknowledged} claimed={line.position.claimed} remaining={line.position.workshopRemaining} unit={line.unit ?? ""} /><div className="comparison"><div><h3>Manufacturer-confirmed</h3><dl><dt>Dispatched</dt><dd>{line.position.dispatched}</dd><dt>Accepted returns</dt><dd>{line.position.accepted}</dd><dt>Physically returned rejects</dt><dd>{line.position.rejected}</dd><dt>Outstanding</dt><dd className="emphasis"><StableValue value={`${line.position.outstanding} ${line.unit}`} /></dd></dl></div><div><h3>Workshop-reported</h3><dl><dt>Acknowledged</dt><dd>{line.position.acknowledged ?? "Unknown"}</dd><dt>Reported returns</dt><dd>{line.position.claimed}</dd><dt>Reported remaining</dt><dd>{line.position.workshopRemaining ?? "Unknown"}</dd><dt>Position</dt><dd><Badge value={line.position.workshopPositionState} /></dd></dl></div></div><div className="value-row"><span>Known outstanding value: <strong>{rupees(line.position.outstandingValue)}</strong></span><span>Pending receipt: {line.position.pending} {line.unit}</span></div>{line.position.returnStates.map(r => <p key={r.reportId}><Badge value={r.status} /> {r.reported} reported / {r.allocated} received · Difference {r.difference} {line.unit}</p>)}</> : <p>Draft quantity: {line.quantity ?? "Unknown"} {line.unit}. No confirmed ledger effect.</p>}</section>)}</div>
        <section className="panel" id="deadlines"><h2>Deadline assessments</h2>{c.deadlines.map(d => <p key={`${d.lineId}:${d.kind}`}>{d.materialName} · {d.kind}: <Badge value={d.monitoringState} /> Due {dateLabel(d.dueDate)} · Basis {dateLabel(d.basisDate)} · {d.remainingDays ?? "Unknown"} days remaining{d.historicalLate ? " · Historical lateness retained" : ""}{d.reviewReason ? ` · ${d.reviewReason}` : ""}</p>)}</section><div id="operations"><ChallanOperations detail={c} today={businessToday()} /></div><ChallanHistory detail={c} /></>;
    } else notFound();
  } else if (path[0] === "workshops") {
    if (path.length === 1) content = <><PageHead title="Workshops" description="Your external processing partners and their material obligations." /><section className="panel"><h2>Directory</h2><WorkshopDirectory /></section><section className="panel"><h2>Register workshop</h2><WorkshopForm /></section></>;
    else if (path.length === 2) {
      const workshop = data.workshops.find(w => w._id === path[1]); if (!workshop) notFound();
      content = <><PageHead title={workshop.name} description={workshop.processingType} /><section className="panel"><Badge value={workshop.status} /><h2>Workshop information</h2><WorkshopForm initial={workshop} /><details><summary>{workshop.status === "ACTIVE" ? "Archive workshop" : "Reactivate workshop"}</summary><p>Archived workshops cannot receive new confirmed dispatches. Existing returns and all history remain available.</p><MutationForm url={`/api/v1/workshops/${workshop._id}/status`} fixed={{ status: workshop.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" }} label={workshop.status === "ACTIVE" ? "Archive workshop" : "Reactivate workshop"} confirm="Change workshop status? Existing records will be retained." /></details></section><section className="panel"><h2>Linked challans</h2><ChallanRegister names={[...names]} workshopId={workshop._id} /></section></>;
    } else notFound();
  } else if (path[0] === "discrepancies" && path.length === 1) content = <><PageHead title="Discrepancies" description="Independent differences and investigation history. Exposures may overlap and are not added together." /><section className="panel"><DiscrepancyRegister /></section></>;
  else if (path[0] === "deadlines" && path.length === 1) {
    content = <><PageHead title="Deadlines" description="Operational return targets and statutory assessment are tracked separately." /><p className="notice">Standard periods use the versioned CGST policy. Missing commencement evidence and exceptional boundaries require review. Historical lateness is retained after fulfillment.</p><section className="panel"><DeadlineRegister /></section></>;
  } else if (path[0] === "settings" && (path.length === 1 || path[1] === "integrations" && path.length === 2)) content = <><PageHead title="Settings" description="Organization details and external Claude connection." /><section className="panel"><h2>Organization</h2><ProfileForm initial={data.organization ?? undefined} /></section><section className="panel" id="claude-integration"><span className="eyebrow">EXTERNAL CONNECTION</span><h2>Claude / MCP</h2><Badge value="AUTHORIZATION_UNVERIFIED" /><p>Business use cases are implemented and tested locally. Production OAuth activation awaits verified authorization-generation binding and an actual Claude connection test.</p><CopyText label="Resource URL" value={process.env.MCP_RESOURCE_URL ?? "Not configured"} /><ol><li>Create your organization and register the intended workshop in this application.</li><li>For remote Claude, use an authorized reachable HTTPS endpoint and configure its exact resource URL in Clerk. A localhost URL is available only to local clients.</li><li>Connect using the same Clerk identity as this workspace, review the requested access and grant consent. Connection settings and a successful probe alone do not establish business authorization.</li><li>Upload an authorized or fictional challan to Claude, create a draft, then open its returned app link and review every field before confirming dispatch.</li></ol><CopyText label="Draft prompt" value="List my registered workshops. Extract the attached challan into a draft, leaving uncertain fields unset. Ask me to select the workshop if ambiguous. Use one stable UUID operationId for creation and reuse it for retries. Return the draft link for my review; do not confirm dispatch." /><CopyText label="Read prompt" value="Show my current outstanding materials and discrepancies by workshop and unit. Keep confirmed physical quantities separate from workshop statements. Explain pending receipt versus disputed shortages, retain unknown values, and include deadline basis and app links." /><p>{data.mcp.filter(g => g.status === "ACTIVE").length} local active grants. Disconnect invalidates local access after commit, including retries. Provider revocation and fresh reconnect are still acceptance gates.</p><MutationForm url="/api/v1/integrations/mcp/revoke" fixed={{}} label="Disconnect Claude access" confirm="Revoke all your local Claude connection grants? Old submissions and drafts remain in history. Reconnect requires fresh verified authorization." /><p>Documents uploaded to Claude are processed by your own external AI provider. This application performs deterministic reconciliation.</p></section></>;
  else notFound();
  return <WorkspaceShell organization={data.organization?.name ?? "Manufacturer"} active={path[0] === "outstanding-materials" ? "dashboard" : path[0]}>{content}</WorkspaceShell>;
}
