import { MongoClient } from "mongodb";
import { POOL_OPTIONS, verifyRuntimeRole } from "../../src/infrastructure/db/pool";
import { inspectSchema } from "../../src/infrastructure/db/repositories/schema";
import { repository } from "../../src/infrastructure/db/repositories/platform";
import { loadEvidence } from "../../src/modules/platform/evidence";
import { reportingProjections } from "../../src/modules/platform/projections";
import { numbering } from "../../src/modules/platform/policy";
import { Platform } from "../../src/modules/platform/service";
import type { Actor, Collections } from "../../src/modules/platform/model";
import { writeFile } from "node:fs/promises";
import { id } from "../../src/modules/platform/validation";

if (!process.env.MONGODB_URI || !process.env.MONGODB_DB_NAME || process.env.MIGRATION_MONGODB_URI) throw new Error("Use the restricted runtime environment.");
const client = new MongoClient(process.env.MONGODB_URI, POOL_OPTIONS);
const apply = process.argv.includes("--apply");
const scopeIndex = process.argv.indexOf("--org-id");
const scopedOrgId = scopeIndex >= 0 ? id.parse(process.argv[scopeIndex + 1]) : undefined;
if (apply && !scopedOrgId) throw new Error("Writes require one explicitly approved --org-id scope. Default execution is a read-only preview.");
let processed = 0;
try {
  await client.connect(); await verifyRuntimeRole(client, process.env.MONGODB_DB_NAME);
  const db = client.db(process.env.MONGODB_DB_NAME);
  if ((await inspectSchema(db)).length) throw new Error("Install the current schema first.");
  const platform = new Platform(db, client);
  const preview: { orgId: string; organizationName: string; challans: number; projections: number; projectionsWithoutCurrentView: number }[] = [];
  for await (const membership of db.collection<Collections["memberships"]>("memberships").find({ status: "ACTIVE", ...(scopedOrgId ? { orgId: scopedOrgId } : {}) })) {
    if (!apply) {
      const orgId = membership.orgId;
      const organization = await db.collection<Collections["organizations"]>("organizations").findOne({ _id: orgId, orgId }, { projection: { name: 1 } });
      preview.push({ orgId, organizationName: organization?.name ?? "Workspace", challans: await db.collection("challans").countDocuments({ orgId }), projections: await db.collection("challan_line_positions").countDocuments({ orgId }), projectionsWithoutCurrentView: await db.collection("challan_line_positions").countDocuments({ orgId, current: { $exists: false } }) });
      continue;
    }
    const actor: Actor = { kind: "MANUFACTURER", userId: membership.userId, membershipId: membership._id, orgId: membership.orgId };
    let after = "";
    while (true) {
      const batch = await platform.read(actor, repo => repo.page("challans", {}, after, 100));
      if (!batch.length) break;
      for (const head of batch) {
        const session = client.startSession();
        try {
          await session.withTransaction(async () => {
            const repo = repository(db, actor, session);
            // Every application write locks this membership too. Rebuilding a
            // derived view cannot race a receipt/revoke or alter parent revision.
            await platform.authorize(repo, actor, true);
            const challan = (await repo.one("challans", { _id: head._id }))!;
            if (challan.reference && challan.challanDate) await repo.set("challans", challan._id, numbering(challan.reference, challan.challanDate));
            if (["ACTIVE", "CLOSED"].includes(challan.lifecycle)) {
              const evidence = await loadEvidence(repo, challan);
              for (const projection of reportingProjections(challan, evidence)) await repo.set("challan_line_positions", projection.lineId, projection.fields, true);
            }
          }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
          processed++;
        } finally { await session.endSession(); }
      }
      after = batch.at(-1)!._id;
    }
  }
  if (!apply) {
    await writeFile("docs/evidence/reporting-migration-preview.json", JSON.stringify({ mode: "READ_ONLY_PREVIEW", records: preview, writesPerformed: 0 }, null, 2));
    console.log(JSON.stringify({ event: "reporting_migration_preview", workspaces: preview.length, challans: preview.reduce((sum, r) => sum + r.challans, 0), projectionsWithoutCurrentView: preview.reduce((sum, r) => sum + r.projectionsWithoutCurrentView, 0), writesPerformed: 0, report: "docs/evidence/reporting-migration-preview.json" }));
  } else console.log(JSON.stringify({ event: "reporting_projection_rebuilt", processed, changedLedgerEvents: 0, changedParentRevisions: 0 }));
} catch {
  console.error("Reporting rebuild failed. Completed records are safe to rebuild again; source histories remain unchanged."); process.exitCode = 1;
} finally { await client.close(); }
