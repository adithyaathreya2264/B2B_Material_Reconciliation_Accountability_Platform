import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { WorkflowFixture } from "./helpers/workflow-fixture";

describe.skipIf(!process.env.TEST_RUNTIME_MONGODB_URI)("NFR-008 real application restart persistence", () => {
  const f = new WorkflowFixture(), origin = "http://localhost:3000";
  let child: ChildProcess | undefined;
  beforeAll(() => f.open());
  async function stop() {
    if (!child) return;
    const owned = child; child = undefined;
    const exited = new Promise<void>(resolve => owned.once("exit", () => resolve()));
    owned.kill();
    await Promise.race([exited, new Promise<void>(resolve => setTimeout(resolve, 5000))]);
    if (owned.exitCode === null && owned.signalCode === null) { owned.kill("SIGKILL"); await exited; }
  }
  afterAll(async () => { try { await stop(); } finally { await f.close(); } });
  async function start() {
    const env: NodeJS.ProcessEnv = { ...process.env, MONGODB_URI: process.env.TEST_RUNTIME_MONGODB_URI!, MONGODB_DB_NAME: process.env.TEST_DB_NAME! };
    delete env.TEST_CLEANUP_MONGODB_URI; delete env.MIGRATION_MONGODB_URI;
    child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start"], { env, stdio: "ignore" });
    let failed = false; child.once("error", () => { failed = true; });
    const until = Date.now() + 15000;
    while (Date.now() < until) {
      if (failed || child.exitCode !== null) throw new Error("Owned application server could not start.");
      if (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(500) }).then(r => r.ok).catch(() => false)) return child.pid;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error("Owned application server did not become live.");
  }
  it("retains a committed receipt and a scoped session across two owned processes", async () => {
    if (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(500) }).then(() => true).catch(() => false)) throw new Error("Stop the existing localhost server before running the restart test; no unrelated process is stopped.");
    const owner = await f.owner("restart"), a = await f.active(owner, "10");
    await f.service.receipt(owner, randomUUID(), a.id, { expectedRevision: (await f.detail(owner, a.id)).revision, receiptDate: "2026-11-03", lines: [{ lineId: a.lineId, acceptedQuantity: "3", rejectedQuantity: "0" }] });
    const firstPid = await start();
    const exchange = await fetch(`${origin}/api/v1/workshop-portal/exchange`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: a.token }), signal: AbortSignal.timeout(20000) });
    expect(exchange.status).toBe(200);
    const cookie = exchange.headers.get("set-cookie")?.split(";")[0];
    expect(Boolean(cookie)).toBe(true);
    const read = () => fetch(`${origin}/api/v1/workshop-portal/${a.actor.grantId}/challan`, { headers: { Cookie: cookie! }, signal: AbortSignal.timeout(20000) });
    const beforeResponse = await read(); expect(beforeResponse.status).toBe(200); const before = await beforeResponse.json();
    await stop(); const secondPid = await start();
    const afterResponse = await read(); expect(afterResponse.status).toBe(200); const after = await afterResponse.json();
    expect(firstPid !== secondPid).toBe(true);
    expect(after.data).toEqual(before.data);
    expect(after.data.lines[0].receipts).toMatchObject([{ accepted: "3", rejected: "0" }]);
    await f.service.revokeGrant(owner, randomUUID(), a.id, a.actor.grantId, { expectedRevision: (await f.detail(owner, a.id)).revision });
    expect((await read()).status).toBe(401);
    await writeFile("docs/evidence/restart-persistence.json", JSON.stringify({ differentApplicationProcesses: true, committedMaterialDataRetained: true, scopedSessionSurvivedRestart: true, revokedSessionDeniedAfterRestart: true, fixtureOnly: true, credentialsRecorded: false }, null, 2));
  }, 90000);
});
