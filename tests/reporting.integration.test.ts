import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { WorkflowFixture } from "./helpers/workflow-fixture";
import { challanRegister, dashboardSummary, outstanding } from "../src/modules/platform/queries";
import type { Collections } from "../src/modules/platform/model";
describe.skipIf(!process.env.TEST_RUNTIME_MONGODB_URI)("indexed current reporting on Atlas", () => {
  const f = new WorkflowFixture(); beforeAll(() => f.open(true, Number(process.env.PERFORMANCE_POOL_SIZE ?? "5"))); afterAll(() => f.close());
  it("counts physically fulfilled active lines still awaiting acknowledgement and keeps legal history", async () => {
    const owner = await f.owner("fulfilled-ack"), a = await f.active(owner, "5");
    await f.service.receipt(owner, randomUUID(), a.id, { expectedRevision: (await f.detail(owner, a.id)).revision, receiptDate: "2026-11-03", lines: [{ lineId: a.lineId, acceptedQuantity: "5", rejectedQuantity: "0" }] });
    const summary = await f.service.read(owner, dashboardSummary);
    expect(summary).toMatchObject({ missingAcknowledgementCount: 1, outstandingLineCount: 0, unmatchedReceiptLineCount: 1, knownOutstandingValue: "0.00" });
    expect(await f.service.read(owner, repo => outstanding(repo))).toEqual([]);
    expect(await f.service.read(owner, repo => outstanding(repo, { queueOnly: true, queueType: "ACKNOWLEDGEMENT" }))).toMatchObject([{ lineId: a.lineId, outstanding: "0" }]);
    const rows = await f.service.read(owner, repo => repo.reporting.deadlines("2028-01-01"));
    expect(rows).toMatchObject([{ monitoringState: "FULFILLED", historicalLate: false, remainingDays: -61 }]);
    await f.service.acknowledge(a.actor, randomUUID(), { expectedRevision: (await f.detail(owner, a.id)).revision, submittedByName: "Operator", receiptDate: "2026-11-01", lines: [{ lineId: a.lineId, receivedQuantity: "5" }] });
    expect((await f.service.read(owner, dashboardSummary)).currentReconciliation).toMatchObject({ acknowledgementSubjects: 1, matchedAcknowledgements: 1 });
  });
  it("measures 1,000 challans per tenant under ten concurrent independent actors", async () => {
    const coldStarted = performance.now();
    const actors = [];
    // Only this fixture's generated tenants are bulk seeded. All source rows
    // derive from an actual confirmed service-created dispatch; no existing data
    // is selected or rewritten. Cleanup re-verifies generated identity ownership.
    for (let actorIndex = 0; actorIndex < 10; actorIndex++) {
      const owner = await f.owner(`load-${actorIndex}`), base = await f.active(owner);
      const c = (await f.service.read(owner, repo => repo.one("challans", { _id: base.id })))!;
      const line = (await f.service.read(owner, repo => repo.one("challan_lines", { _id: base.lineId })))!;
      const position = (await f.service.read(owner, repo => repo.one("challan_line_positions", { _id: base.lineId })))!;
      const original = (await f.service.read(owner, repo => repo.find("material_movement_events", { challanId: base.id })))[0];
      const heads = [], lines = [], positions = [], movements = [];
      for (let i = 1; i < 1000; i++) {
        const challanId = randomUUID(), lineId = randomUUID(), movementId = randomUUID(), reference = `LOAD-${actorIndex}-${i}`;
        heads.push({ ...c, _id: challanId, reference, referenceNumber: reference });
        lines.push({ ...line, _id: lineId, challanId });
        positions.push({ ...position, _id: lineId, challanId, reference, current: { ...position.current!, lineId }, deadlines: position.deadlines!.map(d => ({ ...d, basisEventId: movementId })) });
        movements.push({ ...original, _id: movementId, rootEventId: movementId, challanId, lineId });
      }
      await f.service.db.collection<Collections["challans"]>("challans").insertMany(heads);
      await f.service.db.collection<Collections["challan_lines"]>("challan_lines").insertMany(lines);
      await f.service.db.collection<Collections["challan_line_positions"]>("challan_line_positions").insertMany(positions);
      await f.service.db.collection<Collections["material_movement_events"]>("material_movement_events").insertMany(movements);
      actors.push({ owner, base });
    }
    const setupMs = performance.now() - coldStarted;
    console.info("Synthetic workload prepared; measuring warm operations without a concurrent build.");
    const samples: Record<string, number[]> = { register: [], outstanding: [], dashboard: [], receipt: [] };
    let phase = "unmeasured";
    const commands: Record<string, Record<string, { count: number; totalDurationMs: number }>> = {};
    f.client.on("commandSucceeded", event => {
      if (phase === "unmeasured") return;
      const rows = commands[phase] ??= {}, row = rows[event.commandName] ??= { count: 0, totalDurationMs: 0 };
      row.count++; row.totalDurationMs += event.duration;
    });
    const timed = async <T,>(name: string, work: () => Promise<T>) => { const started = performance.now(); const result = await work(); samples[name].push(performance.now() - started); return result; };
    for (const { owner } of actors) {
      const summary = await f.service.read(owner, dashboardSummary);
      expect(summary.counts.challans).toEqual([{ _id: "ACTIVE", count: 1000 }]);
      expect(summary).toMatchObject({ missingAcknowledgementCount: 1000, outstandingLineCount: 1000, knownOutstandingValue: "75000000.00" });
    }
    // Warm-up precedes measured rounds. Provider session verification is kept
    // outside this shared-service load measurement and separately evidenced by UI.
    await Promise.all(actors.map(({ owner }) => f.service.read(owner, repo => challanRegister(repo, { limit: 26 }))));
    for (let round = 0; round < 5; round++) {
      phase = "register"; await Promise.all(actors.map(async ({ owner }) => { expect((await timed("register", () => f.service.read(owner, repo => challanRegister(repo, { limit: 26 })))).length).toBe(26); }));
      phase = "outstanding"; await Promise.all(actors.map(async ({ owner }) => { expect((await timed("outstanding", () => f.service.read(owner, repo => outstanding(repo, { limit: 26 })))).length).toBe(26); }));
      phase = "dashboard"; await Promise.all(actors.map(({ owner }) => timed("dashboard", () => f.service.read(owner, dashboardSummary))));
    }
    phase = "receipt";
    for (let round = 0; round < 3; round++) await Promise.all(actors.map(({ owner, base }) => timed("receipt", () => f.service.receipt(owner, randomUUID(), base.id, { expectedRevision: String(3 + round), receiptDate: "2026-11-03", lines: [{ lineId: base.lineId, acceptedQuantity: "1", rejectedQuantity: "0" }] }))));
    phase = "unmeasured";
    const results = Object.fromEntries(Object.entries(samples).map(([name, values]) => { const sorted = values.toSorted((a, b) => a - b); return [name, { count: values.length, p50Ms: Math.round(sorted[Math.ceil(sorted.length * 0.5) - 1]), p95Ms: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]), maximumMs: Math.round(sorted.at(-1)!) }]; }));
    await writeFile(`docs/evidence/reporting-performance${process.env.PERFORMANCE_POOL_SIZE === "10" ? "-pool10" : ""}.json`, JSON.stringify({ workload: { independentActors: 10, tenantCount: 10, challansPerTenant: 1000, totalChallans: 10000, maxPoolSize: f.client.options.maxPoolSize }, coldDatabaseInitializationMs: Math.round(f.initializationMs), setupMs: Math.round(setupMs), scope: "Shared service + real Atlas, snapshot authorization and current projections. Excludes Clerk verification and browser rendering. Command diagnostics contain names/counts/durations only.", targetsMs: { readP95: 500, writeP95: 1000 }, results, commands, meetsTargets: Object.entries(results).every(([name, r]) => r.p95Ms <= (name === "receipt" ? 1000 : 500)) }, null, 2));
    // Correctness and workload completion are assertions. Timing results are
    // explicit acceptance evidence, never hidden by a generous test timeout.
    expect(Object.values(results).every(r => r.count >= 30)).toBe(true);
  }, 300000);
});
