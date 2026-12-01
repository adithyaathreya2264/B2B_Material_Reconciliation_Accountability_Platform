import { test, expect, type BrowserContext, type Page, type Locator } from "@playwright/test";
import { createClerkClient } from "@clerk/backend";
import { randomBytes, randomUUID } from "node:crypto";
import { cleanupUiIdentity } from "../helpers/ui-cleanup";
import { MongoClient } from "mongodb";
import { verifyProviderOAuth } from "../helpers/provider-oauth";

const run = randomUUID(), clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
let userId: string, manufacturer: BrowserContext, app: Page;
const reference = `UI-${run.slice(0, 8)}`, workshopName = `UI workshop ${run.slice(0, 8)}`;
let workshopId: string;
let fixturePassword: string;
let checkedDialogKeyboard = false;
type FrontendClerk = { loaded: boolean; client: { signIn: { create(input: { strategy: "ticket"; ticket: string }): Promise<{ status: string; createdSessionId: string }> } }; setActive(input: { session: string }): Promise<void> };

async function navigateShared(page: Page, url: string) {
  try { await page.goto(url); } catch { throw new Error("Unable to open the synthetic workshop link; capability URL omitted."); }
  await expect.poll(() => /^\/w\/[\da-f-]+$/.test(new URL(page.url()).pathname) && new URL(page.url()).hash === "").toBe(true);
}
async function confirm(page: Page, form: Locator) {
  await form.locator('button[type="submit"]').click();
  const dialog = page.getByRole("dialog"); await expect(dialog).toBeVisible();
  if (!checkedDialogKeyboard) {
    await expect(dialog.getByRole("button", { name: "Back to form" })).toBeFocused();
    await page.keyboard.press("Tab"); await expect(dialog.getByRole("button", { name: "Confirm and record" })).toBeFocused();
    await page.keyboard.press("Tab"); await expect(dialog.getByRole("button", { name: "Back to form" })).toBeFocused();
    await page.keyboard.press("Escape"); await expect(dialog).not.toBeVisible(); await expect(form.locator('button[type="submit"]')).toBeFocused();
    await form.locator('button[type="submit"]').click(); await expect(dialog).toBeVisible(); checkedDialogKeyboard = true;
  }
  await dialog.getByRole("button", { name: "Confirm and record" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('form[aria-busy="true"]')).toHaveCount(0);
}
async function open(page: Page, name: string) {
  const details = page.locator("details").filter({ has: page.locator("summary", { hasText: name }) }).first();
  if (!await details.getAttribute("open").then(v => v !== null)) await details.locator("summary").first().click();
}
async function api(page: Page, path: string, data?: unknown, method = "POST") {
  const r = await page.request.fetch(`/api/v1/${path}`, { method: data ? method : "GET", headers: { Origin: "http://localhost:3000", "Idempotency-Key": randomUUID() }, ...(data ? { data } : {}) });
  expect(r.ok(), `API fixture ${path.split("/")[0]} status ${r.status()}`).toBe(true);
  return (await r.json()).data;
}
async function activeFixture(page: Page, options: { quantity?: string; unit?: string; value?: string | null; category?: string } = {}) {
  const w = await api(page, "workshops", { name: `Synthetic partner ${randomUUID().slice(0, 8)}`, processingType: "Inspection" });
  const c = await api(page, "challans", { reference: `E2E-${randomUUID().slice(0, 8)}`, workshopId: w.workshopId, challanDate: "2026-11-01", dispatchDate: "2026-11-01", dispatchSource: "PRINCIPAL_PREMISES", notes: "PRIVATE MANUFACTURER NOTE", lines: [{ materialName: "Fixture material", quantity: options.quantity ?? "500", unit: options.unit ?? "PCS", category: options.category ?? "INPUT", unitMaterialValue: options.value === undefined ? "150" : options.value, notes: "PRIVATE LINE NOTE" }] });
  const confirmed = await api(page, `challans/${c.challanId}/confirm`, { expectedRevision: c.revision });
  const grant = await api(page, `challans/${c.challanId}/access-links`, { expectedRevision: confirmed.revision });
  return { id: c.challanId as string, path: `/challans/${c.challanId}`, shareUrl: grant.shareUrl as string, grantId: grant.grantId as string, workshopId: w.workshopId as string };
}
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180000);
  fixturePassword = `A!8${randomBytes(24).toString("base64url")}`;
  const user = await clerk.users.createUser({ emailAddress: [`mrap-${run}+clerk_test@example.com`], password: fixturePassword, firstName: "Synthetic", lastName: "UI tester", privateMetadata: { fixtureRun: run } });
  userId = user.id;
  const testing = await clerk.testingTokens.createTestingToken();
  manufacturer = await browser.newContext(); app = await manufacturer.newPage();
  // Clerk's documented testing token bypasses bot challenges, not application authorization.
  await manufacturer.route("https://**.clerk.accounts.dev/**", async route => { const url = new URL(route.request().url()); url.searchParams.set("__clerk_testing_token", testing.token); await route.continue({ url: url.toString() }).catch(() => route.abort().catch(() => undefined)); });
  await app.goto("/sign-in");
  await app.waitForFunction(() => (window as unknown as { Clerk: FrontendClerk }).Clerk?.loaded);
  const ticket = await clerk.signInTokens.createSignInToken({ userId, expiresInSeconds: 300 });
  const status = await app.evaluate(async token => {
    const c = (window as unknown as { Clerk: FrontendClerk }).Clerk;
    try { const signIn = await c.client.signIn.create({ strategy: "ticket", ticket: token }); if (signIn.status === "complete") await c.setActive({ session: signIn.createdSessionId }); return signIn.status; } catch { return "failed"; }
  }, ticket.token);
  expect(status).toBe("complete");
  await app.goto("/onboarding"); await expect(app.getByRole("heading", { name: "Set up your organization" })).toBeVisible();
  await app.screenshot({ path: "docs/evidence/frontend-after/onboarding.png", fullPage: true });
  await app.getByLabel("Organization name").fill("Synthetic UI manufacturer"); await app.getByLabel("Owner name").fill("Synthetic owner");
  await app.getByRole("button", { name: "Create organization" }).click(); await expect(app).toHaveURL(/\/dashboard$/);
});

test("E2E-06/09: uncertain network retry, double submission and revision conflict preserve entries and commit once", async () => {
  const f = await activeFixture(app); await app.goto(f.path); await open(app, "Record physical receipt");
  const receipt = app.getByRole("form", { name: "Confirm physical receipt", exact: true });
  await receipt.getByLabel("Actual receipt date").fill("2026-11-03"); await receipt.getByLabel("Accepted quantity", { exact: true }).fill("10");
  const keys: string[] = []; let loseResponse = true;
  await app.route(`**/api/v1/challans/${f.id}/receipts`, async route => {
    keys.push(route.request().headers()["idempotency-key"]);
    const result = await route.fetch();
    if (loseResponse) { loseResponse = false; await route.abort("failed"); } else await route.fulfill({ response: result });
  });
  try {
    await receipt.getByRole("button", { name: "Confirm physical receipt", exact: true }).click();
    await app.getByRole("dialog").getByRole("button", { name: "Confirm and record" }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await expect(receipt.getByRole("alert")).toContainText("outcome is unknown"); await expect(receipt.getByLabel("Accepted quantity", { exact: true })).toHaveValue("10");
    expect(keys).toHaveLength(1);
    await confirm(app, receipt); expect(keys).toHaveLength(2); expect(keys[0]).toBe(keys[1]);
    let detail = await api(app, `challans/${f.id}`); expect(detail.lines[0].position.outstanding).toBe("490"); expect(detail.lines[0].receipts).toHaveLength(1);
    await receipt.getByLabel("Accepted quantity", { exact: true }).fill("7");
    await api(app, `challans/${f.id}/receipts`, { expectedRevision: detail.revision, receiptDate: "2026-11-03", lines: [{ lineId: detail.lines[0].lineId, acceptedQuantity: "5", rejectedQuantity: "0" }] });
    await confirm(app, receipt); await expect(receipt.getByRole("alert")).toContainText("changed in another session"); await expect(receipt.getByRole("button", { name: "Confirm physical receipt", exact: true })).toBeDisabled();
    await receipt.getByRole("button", { name: "Load current record" }).click(); await expect(receipt.getByRole("button", { name: "Confirm physical receipt", exact: true })).toBeEnabled(); await expect(receipt.getByLabel("Accepted quantity", { exact: true })).toHaveValue("7"); await expect(app.locator("#positions")).toContainText("485 PCS");
    expect(keys).toHaveLength(3); // Loading current evidence never resubmits the stale command.
    await confirm(app, receipt); detail = await api(app, `challans/${f.id}`); expect(detail.lines[0].position.outstanding).toBe("478"); expect(detail.lines[0].receipts).toHaveLength(3);
  } finally { await app.unroute(`**/api/v1/challans/${f.id}/receipts`); }
});
test.afterAll(async () => {
  await manufacturer?.close();
  if (!userId) return;
  await cleanupUiIdentity(userId, run);
});

test("E2E-01/08: actual Clerk onboarding, workshop CRUD and draft review are usable without Claude", async () => {
  await app.goto("/workshops"); await expect(app.getByRole("heading", { name: "Directory", exact: true })).toBeVisible();
  await app.getByLabel("Workshop name").fill(workshopName); await app.getByLabel("Processing type").fill("Plating");
  await app.getByRole("button", { name: "Create workshop" }).click(); await expect(app).toHaveURL(/\/workshops\/[\da-f-]+$/);
  workshopId = app.url().split("/").at(-1)!;
  await app.getByLabel("Contact person").fill("Synthetic operator"); await app.getByRole("button", { name: "Save workshop" }).click(); await expect(app.getByRole("status")).toContainText("Recorded successfully");
  await open(app, "Archive workshop"); await confirm(app, app.getByRole("form", { name: "Archive workshop" })); await expect(app.locator(".badge")).toHaveText("INACTIVE");
  await open(app, "Reactivate workshop"); await confirm(app, app.getByRole("form", { name: "Reactivate workshop" })); await expect(app.locator(".badge")).toHaveText("ACTIVE");
  await app.goto("/challans/new"); await app.getByLabel("Challan reference", { exact: true }).fill(`${reference}-INCOMPLETE`); await app.getByLabel("Challan date", { exact: true }).fill(""); await app.getByLabel("Actual dispatch date", { exact: true }).fill(""); await app.getByLabel("Dispatch source", { exact: true }).selectOption("");
  await app.getByRole("button", { name: "Save draft", exact: true }).click(); await expect(app).toHaveURL(/\/challans\/[\da-f-]+$/);
  await expect(app.getByRole("button", { name: "Confirm dispatch", exact: true })).toBeDisabled(); await expect(app.getByText("Complete before confirmation")).toBeVisible();
  const incompletePath = new URL(app.url()).pathname; await app.getByRole("link", { name: "Edit draft", exact: true }).click(); await expect(app.getByLabel("Challan date", { exact: true })).toHaveValue(""); await expect(app.getByLabel("Actual dispatch date", { exact: true })).toHaveValue(""); await expect(app.getByLabel("Dispatch source", { exact: true })).toHaveValue(""); await app.goto(incompletePath);
  await confirm(app, app.getByRole("form", { name: "Discard draft" })); await expect(app.locator(".context-row")).toContainText("CANCELLED");
});

test("E2E-03–05: independent mobile workshop and manufacturer complete the persisted 500/350/320 golden flow", async ({ browser }) => {
  test.setTimeout(360000);
  if (!workshopId) workshopId = (await api(app, "workshops", { name: workshopName, processingType: "Plating" })).workshopId;
  await app.goto("/challans/new"); await app.getByLabel("Challan reference", { exact: true }).fill(reference); await app.getByLabel("Workshop", { exact: true }).selectOption(workshopId);
  await app.getByLabel("Challan date", { exact: true }).fill("2026-11-01"); await app.getByLabel("Actual dispatch date", { exact: true }).fill("2026-11-01");
  await app.getByLabel("Material name", { exact: true }).fill("Steel brackets"); await app.getByLabel("Dispatched quantity", { exact: true }).fill("500"); await app.getByLabel("Unit material value (INR, optional)").fill("150");
  await app.getByLabel("Internal notes").fill("PRIVATE UI FINANCE NOTE");
  await app.getByRole("button", { name: "Save draft", exact: true }).click(); await expect(app).toHaveURL(/\/challans\/[\da-f-]+$/);
  const challanPath = new URL(app.url()).pathname;
  await confirm(app, app.getByRole("form", { name: "Confirm dispatch", exact: true })); await expect(app.locator(".context-row")).toContainText("ACTIVE");
  await expect(app.locator("#positions")).toContainText("500 PCS"); await expect(app.getByRole("link", { name: "Edit draft", exact: true })).toHaveCount(0);
  await confirm(app, app.getByRole("form", { name: "Create workshop link" }));
  const shareUrl = await app.getByLabel("Workshop access link", { exact: true }).inputValue();
  const independent = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), workshop = await independent.newPage();
  try {
    await navigateShared(workshop, shareUrl); const portalPath = new URL(workshop.url()).pathname;
    expect(new URL(workshop.url()).hash === "").toBe(true); expect((await independent.cookies()).some(cookie => cookie.name === "__session")).toBe(false);
    await expect(workshop.locator("body")).not.toContainText("PRIVATE UI FINANCE NOTE"); await expect(workshop.locator("body")).not.toContainText("₹");
    const ack = workshop.getByRole("form", { name: "Record acknowledgement", exact: true });
    await ack.getByLabel("Your name").fill("Workshop operator"); await ack.getByLabel("Actual received date").fill("2026-11-01"); await ack.getByLabel("Actual received quantity", { exact: false }).fill("500"); await confirm(workshop, ack);
    await expect(workshop.getByText("Acknowledged receipt:")).toContainText("500 PCS");
    await open(workshop, "Report a material return"); const returned = workshop.getByRole("form", { name: "Record return report", exact: true });
    await returned.getByLabel("Your name").fill("Workshop operator"); await returned.getByLabel("Return dispatch date").fill("2026-11-02"); await returned.getByLabel("Quantity dispatched back", { exact: false }).fill("350"); await returned.getByLabel("Your return reference").fill("RET-001"); await confirm(workshop, returned);
    await expect(workshop.locator(".report")).toContainText("350 PCS reported"); await workshop.reload(); await expect(workshop.locator("#submissions")).toContainText("350 PCS");
    await app.goto(challanPath); await open(app, "Record physical receipt"); const receipt = app.getByRole("form", { name: "Confirm physical receipt", exact: true });
    await receipt.getByLabel("Actual receipt date").fill("2026-11-03"); await receipt.getByLabel("Workshop return report").selectOption({ label: "RET-001 · 350 PCS" }); await receipt.getByLabel("Accepted quantity", { exact: true }).fill("300"); await receipt.getByLabel("Physically returned rejected quantity").fill("20"); await receipt.getByLabel("Rejection reason").fill("Damaged but physically received");
    await expect(receipt).toContainText("Resulting outstanding: 180 PCS"); await confirm(app, receipt);
    await expect(app.locator("#positions")).toContainText("180 PCS"); await expect(app.locator("#positions")).toContainText("PARTIALLY MATCHED");
    await app.locator("summary", { hasText: "Inspect return RET-001" }).click(); const inspection = app.getByRole("form", { name: "Record inspection", exact: true }); await inspection.getByLabel("Count status").selectOption("COMPLETE"); await inspection.getByLabel("Inspection date").fill("2026-11-03"); await confirm(app, inspection);
    await expect(app.locator("#positions")).toContainText("DISPUTED"); await expect(app.locator("#discrepancies")).toContainText("30 PCS");
    await app.locator("#discrepancies > details > summary").first().click(); await expect(app.locator("#discrepancies")).toContainText("₹4,500.00");
    await app.screenshot({ path: "docs/evidence/ui/manufacturer-golden.png", fullPage: true });
    // A distinct receipt resolves the inspected shortage; it does not duplicate the earlier receipt.
    await receipt.getByLabel("Actual receipt date").fill("2026-11-03"); await receipt.getByLabel("Workshop return report").selectOption({ label: "RET-001 · 350 PCS" }); await receipt.getByLabel("Accepted quantity", { exact: true }).fill("30"); await receipt.getByLabel("Physically returned rejected quantity").fill("0"); await confirm(app, receipt);
    await expect(app.locator("#positions")).toContainText("150 PCS"); await expect(app.locator("#positions")).toContainText("MATCHED"); await expect(app.locator("#discrepancies")).toContainText("RECONCILED");
    await workshop.goto(portalPath); await expect(workshop.locator(".report")).toContainText("350 PCS"); await workshop.screenshot({ path: "docs/evidence/ui/workshop-mobile.png", fullPage: true });
    expect(await workshop.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await open(workshop, "Report a material return");
    const finalReturn = workshop.getByRole("form", { name: "Record return report", exact: true });
    await finalReturn.getByLabel("Your name").fill("Workshop operator"); await finalReturn.getByLabel("Return dispatch date").fill("2026-11-04"); await finalReturn.getByLabel("Quantity dispatched back", { exact: false }).fill("150"); await finalReturn.getByLabel("Your return reference").fill("RET-002"); await confirm(workshop, finalReturn);
    await app.goto(challanPath); await open(app, "Record physical receipt");
    await receipt.getByLabel("Actual receipt date").fill("2026-11-05"); await receipt.getByLabel("Workshop return report").selectOption({ label: "RET-002 · 150 PCS" }); await receipt.getByLabel("Accepted quantity", { exact: true }).fill("150"); await receipt.getByLabel("Physically returned rejected quantity").fill("0"); await confirm(app, receipt);
    await expect(app.locator("#positions")).toContainText("0 PCS"); await confirm(app, app.getByRole("form", { name: "Close reconciled challan" })); await expect(app.locator(".context-row")).toContainText("CLOSED");
    const reopen = app.getByRole("form", { name: "Reopen for review" }); await reopen.getByLabel("Reason", { exact: true }).fill("Review completed physical receipts"); await confirm(app, reopen); await expect(app.locator(".context-row")).toContainText("ACTIVE");
    await app.locator(".grant").first().getByRole("button", { name: "Revoke", exact: true }).click(); await app.getByRole("dialog").getByRole("button", { name: "Confirm and record" }).click(); await expect(app.locator(".grant").first()).toContainText("Revoked");
    await workshop.reload(); await expect(workshop.getByRole("heading", { name: "Workshop access unavailable" })).toBeVisible();
  } finally { await independent.close(); }
});

test("E2E-05/07: zero inspections, explanations, corrections and whole-receipt allocations retain readable history", async ({ browser }) => {
  test.setTimeout(360000);
  const f = await activeFixture(app, { quantity: "100", value: "0" });
  const independent = await browser.newContext({ viewport: { width: 390, height: 844 } }), workshop = await independent.newPage();
  try {
    await navigateShared(workshop, f.shareUrl);
    const portalPath = new URL(workshop.url()).pathname;
    const ack = workshop.getByRole("form", { name: "Record acknowledgement", exact: true });
    await ack.getByLabel("Your name").fill("Counter"); await ack.getByLabel("Actual received date").fill("2026-11-01"); await ack.getByLabel("Actual received quantity", { exact: false }).fill("0"); await ack.getByLabel("Notes", { exact: false }).fill("Nothing counted initially"); await confirm(workshop, ack);
    await expect(workshop.getByText("Acknowledged receipt:")).toContainText("0 PCS");
    await open(workshop, "Correct your acknowledgement"); const correctedAck = workshop.getByRole("form", { name: "Append acknowledgement correction" }); await correctedAck.getByLabel("Your name").fill("Counter"); await correctedAck.getByLabel("Correct received quantity", { exact: false }).fill("100"); await correctedAck.getByLabel("Reason for correction").fill("Full count completed"); await confirm(workshop, correctedAck); await expect(workshop.getByText("Acknowledged receipt:")).toContainText("100 PCS");
    await open(workshop, "Report a material return"); const returned = workshop.getByRole("form", { name: "Record return report", exact: true }); await returned.getByLabel("Your name").fill("Counter"); await returned.getByLabel("Return dispatch date").fill("2026-11-02"); await returned.getByLabel("Quantity dispatched back", { exact: false }).fill("20"); await returned.getByLabel("Your return reference").fill("ZERO-COUNT"); await confirm(workshop, returned);
    await app.goto(f.path); await expect(app.locator("#positions")).toContainText("₹0.00");
    await app.locator("summary", { hasText: "Inspect return ZERO-COUNT" }).click(); const inspect = app.getByRole("form", { name: "Record inspection", exact: true }); await inspect.getByLabel("Count status").selectOption("COMPLETE"); await inspect.getByLabel("Inspection date").fill("2026-11-03"); await confirm(app, inspect); await expect(inspect.getByRole("alert")).toContainText("A reason is required"); await expect(inspect.getByLabel("Count status")).toHaveValue("COMPLETE"); await inspect.getByLabel("Reason", { exact: true }).fill("Completed count found no physical goods"); await confirm(app, inspect);
    let detail = await api(app, `challans/${f.id}`); expect(detail.lines[0].receipts).toHaveLength(0); await expect(app.locator("#positions")).toContainText("DISPUTED");
    // The family label is humanized; locate the currently actionable quantity.
    const actionable = app.locator("#discrepancies > details").filter({ has: app.locator("summary", { hasText: "20 PCS" }) }).first();
    await actionable.locator("summary").first().click(); const investigation = actionable.getByRole("form", { name: "Record investigation action" }); await investigation.getByLabel("Action", { exact: true }).selectOption("EXPLAIN"); await investigation.getByLabel("Investigation note").fill("Workshop is checking the shipment"); await confirm(app, investigation); await expect(actionable.locator("summary").first()).toContainText("EXPLAINED");
    await open(app, "Record physical receipt"); const receipt = app.getByRole("form", { name: "Confirm physical receipt", exact: true }); await receipt.getByLabel("Actual receipt date").fill("2026-11-03"); await receipt.getByLabel("Accepted quantity", { exact: true }).fill("10"); await confirm(app, receipt);
    detail = await api(app, `challans/${f.id}`); const root = detail.lines[0].receipts[0];
    const receiptDetails = app.locator("details").filter({ has: app.locator("summary", { hasText: `Receipt ${root.id.slice(0, 8)}` }) }).first(); await receiptDetails.locator("summary").first().click();
    const allocation = receiptDetails.getByRole("form", { name: "Update allocation" }); await allocation.getByLabel("Return report for link").selectOption({ label: "ZERO-COUNT" }); await allocation.getByLabel("Reason", { exact: true }).fill("Whole receipt belongs to this shipment"); await confirm(app, allocation);
    await workshop.goto(portalPath); const revision = workshop.getByRole("form", { name: "Append report revision" }); await workshop.locator("summary", { hasText: "Correct or withdraw this report" }).click(); await expect(revision.getByRole("option", { name: "Withdraw report" })).toHaveCount(0);
    const correction = receiptDetails.getByRole("form", { name: "Append receipt correction" }); await correction.getByLabel("Correct accepted quantity").fill("20"); await correction.getByLabel("Reason", { exact: true }).fill("Second count corrected the recorded receipt"); await confirm(app, correction);
    await expect(app.locator("#positions")).toContainText("80 PCS"); detail = await api(app, `challans/${f.id}`); expect(detail.lines[0].receipts).toHaveLength(1); expect(detail.lines[0].position.returnStates[0].status).toBe("MATCHED");
    await allocation.getByLabel("Action", { exact: true }).selectOption("UNLINK"); await allocation.getByLabel("Reason", { exact: true }).fill("Review association separately"); await confirm(app, allocation);
    await workshop.goto(portalPath); await workshop.locator("summary", { hasText: "Correct or withdraw this report" }).click(); await revision.getByLabel("Action", { exact: true }).selectOption("WITHDRAWAL"); await revision.getByLabel("Your name").fill("Counter"); await revision.getByLabel("Reason for correction").fill("Shipment reference was entered in error"); await confirm(workshop, revision); await expect(workshop.locator(".report")).toContainText("Withdrawn report");
    await app.goto(f.path); await open(app, "Correct confirmed dispatch quantity"); const dispatch = app.getByRole("form", { name: "Append dispatch correction" }); await dispatch.getByLabel("New effective dispatch quantity").fill("110"); await dispatch.getByLabel("Reason", { exact: true }).fill("Dispatch count verified against original record"); await confirm(app, dispatch); await expect(app.locator("#positions")).toContainText("90 PCS");
    await app.locator("#timeline summary", { hasText: "Physical movements and corrections" }).click(); await expect(app.locator("#timeline")).toContainText("Second count corrected the recorded receipt"); await expect(app.getByRole("button", { name: "Close reconciled challan" })).toBeDisabled();
  } finally { await independent.close(); }
});

test("E2E-09: real signed-cursor pages, failed reads, keyboard focus and narrow-screen navigation", async () => {
  for (let i = 0; i < 26; i++) await api(app, "challans", { reference: `PAGE-${run.slice(0, 8)}-${i}` });
  let fail = true;
  await app.route("**/api/v1/challans?**", async route => { if (fail) { await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Temporary failure" } }) }); } else await route.continue(); });
  try {
    await app.goto("/challans"); await expect(app.getByRole("alert").filter({ hasText: "Unable to load challans" })).toBeVisible(); await expect(app.getByText("No matching challans", { exact: true })).toHaveCount(0);
    fail = false; await app.getByRole("button", { name: "Try again", exact: true }).click(); await expect(app.locator("tbody tr")).toHaveCount(25);
    const first = await app.locator("tbody tr").first().innerText(); await app.getByRole("button", { name: "Next page" }).click(); await expect(app.getByText("Page 2", { exact: true })).toBeVisible(); await expect(app.locator("tbody tr").first()).not.toHaveText(first);
    await app.getByRole("button", { name: "Previous page" }).click(); await expect(app.getByText("Page 1", { exact: true })).toBeVisible(); await expect(app.locator("tbody tr")).toHaveCount(25);
    await app.getByLabel("Lifecycle", { exact: true }).selectOption("DRAFT"); await expect(app.locator("tbody tr")).toHaveCount(25); await expect(app.locator("tbody tr .badge").first()).toHaveText("DRAFT");
    // All visible editable controls have an accessible label.
    const unnamed = await app.locator("input:not([type=hidden]),select,textarea").evaluateAll(inputs => inputs.filter(e => !(e.getAttribute("aria-label") || (e as HTMLInputElement).labels?.length)).length); expect(unnamed).toBe(0);
    await app.getByRole("link", { name: "Skip to content" }).focus(); await expect(app.getByRole("link", { name: "Skip to content" })).toBeFocused(); await app.keyboard.press("Enter");
    await app.setViewportSize({ width: 390, height: 844 }); await expect(app.getByText("Workspace menu", { exact: true })).toBeVisible(); await app.getByText("Workspace menu", { exact: true }).click(); await app.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name: "Workshops", exact: true }).click(); await expect(app).toHaveURL(/\/workshops$/);
    await expect(app.getByRole("heading", { name: "Directory", exact: true })).toBeVisible(); await expect(app.getByText("Workspace menu", { exact: true })).toBeVisible();
    expect(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await app.screenshot({ path: "docs/evidence/ui/manufacturer-mobile.png", fullPage: true });
  } finally { await app.unroute("**/api/v1/challans?**"); await app.setViewportSize({ width: 1440, height: 1000 }); }
});

test("E2E-02 UI portion/07: persisted MCP-provenance draft stays editable, mixed units and unknown values remain distinct", async () => {
  const w = await api(app, "workshops", { name: `Mixed units ${run.slice(0, 8)}`, processingType: "Fabrication" });
  const draft = await api(app, "challans", { reference: `MCP-UI-${run.slice(0, 8)}`, workshopId: w.workshopId, challanDate: "2026-11-01", dispatchDate: "2026-11-01", dispatchSource: "DIRECT_SUPPLIER", sourceDocumentRef: "Synthetic photo fixture", lines: [
    { materialName: "Unvalued pieces", quantity: "500", unit: "PCS", category: "INPUT", unitMaterialValue: null },
    { materialName: "Exempt weight", quantity: "1.125", unit: "KG", category: "EXEMPT", unitMaterialValue: "0" },
    { materialName: "Uncertain interpretation", quantity: null, unit: null, category: "UNCLASSIFIED" },
  ] });
  // This is a persisted UI fixture, not evidence of a real Claude tool call (IMP-19–20).
  const client = await new MongoClient(process.env.TEST_RUNTIME_MONGODB_URI!).connect();
  try {
    const db = client.db(process.env.TEST_DB_NAME), user = await db.collection("users").findOne({ identitySubject: userId }), membership = await db.collection("memberships").findOne({ userId: user!._id });
    const result = await db.collection("challans").updateOne({ _id: draft.challanId, orgId: membership!.orgId, lifecycle: "DRAFT", reference: `MCP-UI-${run.slice(0, 8)}`, provenance: "MANUFACTURER_MANUAL" }, { $set: { provenance: "MCP_DRAFT" } }); expect(result.modifiedCount).toBe(1);
  } finally { await client.close(); }
  await app.goto(`/challans/${draft.challanId}/edit`); await expect(app.getByText("Source: Claude via MCP", { exact: false })).toBeVisible();
  const rows = app.locator("fieldset"); await expect(rows).toHaveCount(3); await expect(rows.nth(1).getByLabel("Dispatched quantity", { exact: true })).toHaveValue("1.125"); await expect(rows.nth(2).getByLabel("Dispatched quantity", { exact: true })).toHaveValue("");
  // Unknown units must not silently acquire PCS during review.
  await expect(rows.nth(2).getByLabel("Unit", { exact: true })).toHaveValue("");
  await rows.nth(1).getByLabel("Dispatched quantity", { exact: true }).fill("2.125"); await rows.nth(2).getByRole("button", { name: "Remove material" }).click();
  await app.getByRole("button", { name: "Save draft", exact: true }).click(); await expect(app).toHaveURL(new RegExp(`/challans/${draft.challanId}$`)); await confirm(app, app.getByRole("form", { name: "Confirm dispatch", exact: true }));
  const positions = app.locator("#positions .panel"); await expect(positions.nth(0)).toContainText("500 PCS"); await expect(positions.nth(0)).toContainText("Not valued"); await expect(positions.nth(1)).toContainText("2.125 KG"); await expect(positions.nth(1)).toContainText("₹0.00");
  await app.goto("/deadlines"); const exempt = app.locator("tr").filter({ hasText: "Exempt weight" }); await expect(exempt).toContainText("NOT APPLICABLE"); const unverified = app.locator("tr").filter({ hasText: "Unvalued pieces" }); await expect(unverified).toContainText("REQUIRES REVIEW");
});

test("Frontend enhancement: all surfaces, responsive navigation, reduced motion and authoritative chart labels", async ({ browser }) => {
  test.setTimeout(360000);
  const f = await activeFixture(app);
  const draft = await api(app, "challans", { reference: `VISUAL-${run.slice(0, 8)}` });
  const errors: string[] = [];
  const onError = () => errors.push("Uncaught browser exception");
  app.on("pageerror", onError);
  try {
    await app.goto("/dashboard");
    await expect(app.getByRole("heading", { name: "Outstanding by workshop" })).toBeVisible();
    await app.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
    await expect(app.locator(".workspace")).toHaveAttribute("data-collapsed", "true");
    await expect(app.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Challans", exact: true })).toBeVisible();
    await app.getByRole("button", { name: "Expand sidebar", exact: true }).focus();
    await app.keyboard.press("Enter");
    await expect(app.locator(".workspace")).toHaveAttribute("data-collapsed", "false");
    for (const [name, path] of [["overview", "/dashboard"], ["register", "/challans"], ["new-challan", "/challans/new"], ["detail", f.path], ["edit-draft", `/challans/${draft.challanId}/edit`], ["workshops", "/workshops"], ["workshop-profile", `/workshops/${f.workshopId}`], ["discrepancies", "/discrepancies"], ["deadlines", "/deadlines"], ["outstanding", "/outstanding-materials"], ["settings", "/settings"], ["integration", "/settings/integrations"]]) {
      await app.goto(path); await expect(app.locator("h1").first()).toBeVisible();
      await app.evaluate(async () => { await document.fonts.ready; });
      expect(await app.evaluate(() => [...document.fonts].some(font => /figtree/i.test(font.family) && font.status === "loaded"))).toBe(true);
      expect(await app.locator("body").evaluate(e => getComputedStyle(e).fontFamily)).toMatch(/figtree/i);
      expect(await app.locator("h1").first().evaluate(e => getComputedStyle(e).fontWeight)).toBe("500");
      await expect(app.locator('.table-skeleton')).toHaveCount(0);
      expect(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await app.screenshot({ path: `docs/evidence/frontend-after/${name}.png`, fullPage: true });
    }
    await app.goto(f.path);
    await expect(app.locator(".material-distribution")).toContainText("500 PCS outstanding");
    await expect(app.locator(".material-distribution")).toContainText("Awaiting acknowledgement");
    for (const width of [375, 768, 1024, 1440, 1920]) {
      await app.setViewportSize({ width, height: 1000 }); await app.goto("/dashboard");
      await expect(app.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
      await expect(app.locator(".table-skeleton")).toHaveCount(0);
      expect(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await app.screenshot({ path: `docs/evidence/frontend-after/overview-${width}.png`, fullPage: true });
    }
    await app.setViewportSize({ width: 375, height: 844 });
    await app.getByRole("button", { name: "Workspace menu", exact: true }).click();
    await expect(app.getByRole("dialog", { name: "Workspace navigation" })).toBeVisible();
    await expect(app.getByRole("button", { name: "Close navigation" })).toBeFocused();
    await app.keyboard.press("Escape");
    await expect(app.getByRole("dialog", { name: "Workspace navigation" })).not.toBeVisible();
    await expect(app.getByRole("button", { name: "Workspace menu", exact: true })).toBeFocused();
    await app.emulateMedia({ reducedMotion: "reduce" }); await app.goto(f.path);
    expect(await app.locator(".workspace-main").evaluate(e => getComputedStyle(e).animationName)).toBe("none");
    const independent = await browser.newContext({ viewport: { width: 375, height: 844 }, reducedMotion: "reduce" });
    try { const portal = await independent.newPage(); await navigateShared(portal, f.shareUrl); await expect(portal.getByRole("heading", { name: "Fixture material", exact: true })).toBeVisible(); expect(await portal.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await expect(portal.locator("body")).not.toContainText("PRIVATE MANUFACTURER NOTE"); await portal.screenshot({ path: "docs/evidence/frontend-after/portal-375.png", fullPage: true }); }
    finally { await independent.close(); }
    expect(errors).toHaveLength(0);
  } finally { app.off("pageerror", onError); await app.emulateMedia({ reducedMotion: "no-preference" }); await app.setViewportSize({ width: 1440, height: 1000 }); }
});

test("Frontend public authentication screens retain Clerk and narrow-screen layout", async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    for (const path of ["sign-in", "sign-up"]) {
      for (const width of [375, 1440]) {
        await page.setViewportSize({ width, height: 1000 }); await page.goto(`/${path}`);
        await page.waitForFunction(() => Boolean((window as unknown as { Clerk?: { loaded: boolean } }).Clerk?.loaded));
        await expect(page.getByRole("textbox").first()).toBeVisible();
        await page.evaluate(async () => { await document.fonts.ready; });
        expect(await page.getByRole("textbox").first().evaluate(e => getComputedStyle(e).fontFamily)).toMatch(/figtree/i);
        const primary = page.getByRole("button", { name: "Continue", exact: true });
        await expect(primary).toBeVisible();
        expect(await primary.evaluate(e => getComputedStyle(e).backgroundColor)).toBe("rgb(213, 245, 66)");
        expect(await primary.evaluate(e => getComputedStyle(e).color)).toBe("rgb(23, 26, 20)");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: `docs/evidence/frontend-after/${path}-${width}.png`, fullPage: true });
      }
    }
  } finally { await context.close(); }
});

test("OAuth provider fixture verifies PKCE, official protocol discovery and negative token boundaries", async () => {
  await verifyProviderOAuth(app, clerk, run, `mrap-${run}+clerk_test@example.com`, fixturePassword, userId);
});

test("SEC: stored markup is inert, browser logout denies access, and a real expired Clerk token is rejected", async () => {
  const literal = `<img src=x onerror="window.__mrapInjected=true">`;
  await api(app, "workshops", { name: literal, processingType: "Synthetic security fixture" });
  const navigation = await app.goto("/workshops");
  await expect(app.getByRole("link", { name: literal, exact: true })).toBeVisible();
  await expect(app.locator('img[src="x"]')).toHaveCount(0);
  expect(await app.evaluate(() => Boolean((window as unknown as { __mrapInjected?: boolean }).__mrapInjected))).toBe(false);
  const policy = navigation!.headers()["content-security-policy"];
  expect(policy).toContain("frame-ancestors 'none'"); expect(policy).toContain("'strict-dynamic'");
  expect(navigation!.headers()["referrer-policy"]).toBe("no-referrer");
  const token = await app.evaluate(async () => (window as unknown as { Clerk: { session: { getToken(input: { skipCache: boolean }): Promise<string> } } }).Clerk.session.getToken({ skipCache: true }));
  const sessionRequest = () => fetch("http://localhost:3000/api/v1/me", { headers: { Authorization: `Bearer ${token}`, Origin: "http://localhost:3000" }, signal: AbortSignal.timeout(20000) });
  expect((await sessionRequest()).status).toBe(200);
  const expiry = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).exp as number;
  await app.evaluate(async () => (window as unknown as { Clerk: { signOut(): Promise<void> } }).Clerk.signOut());
  expect((await app.request.get("/api/v1/me")).status()).toBe(401);
  await app.goto("/dashboard"); await expect(app).toHaveURL(/\/sign-in(?:[/?]|$)/);
  const remaining = expiry * 1000 - Date.now() + 6000;
  expect(remaining <= 70000).toBe(true);
  if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
  const expired = await sessionRequest(); expect(expired.status).toBe(401);
  expect(expired.headers.get("cache-control")).toBe("no-store");
});
