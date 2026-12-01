# B2B Material Reconciliation & Accountability Platform

**Working submission draft — founder information, customer validation and assignment instructions are still required from the user.** No paying customers, savings, achievements or completed Claude demonstration are claimed here.

## Problem and customer

The intended buyer is an Indian manufacturing MSME sending materials to external processors such as plating, fabrication or heat-treatment workshops. The problem hypothesis is that delivery documents, spreadsheets and messages leave disagreements about what was dispatched, acknowledged, returned and physically received. Validate the frequency, value and current resolution effort through customer interviews; these are not measured findings.

## Product

Manufacturers confirm dispatches and physical receipts. Workshops independently acknowledge and report returns through a scoped link. Deterministic reconciliation compares those statements without letting a workshop report overwrite the physical ledger. Partial returns, rejected material physically received, pending counting, disputes and reasoned corrections remain distinguishable.

The application preserves history and shows outstanding positions by workshop, material and unit. Unknown acknowledgement or valuation remains unknown. Operational return targets and supported statutory monitoring are separate. Explained discrepancies retain their evidence and do not automatically erase a quantity difference.

External Claude use is optional: the intended connector creates a persistent editable draft from structured extraction, followed by human review and confirmation in the web application. Six shared business tools are implemented/tested; live provider authorization-generation binding and actual Claude acceptance remain open. Manual material workflows operate independently of that integration.

The differentiation hypothesis is a shared accountability workflow with independent counterparty evidence and traceable corrections. MCP alone is not a durable moat. Customer participation, reliability, workflow fit and later integrations must establish defensibility.

## Validation and go-to-market

Start with a small processor/manufacturer pilot. Interview owners and stores/accounts operators about disputed shipments, monthly reconciliation work and willingness to involve workshops. Measure acknowledgement participation, reconciliation subjects matched, time spent reviewing a challan, dispute resolution time and verified avoided loss. Compare against each customer's existing process before claiming improvement.

The source plan's INR 499–2,499 monthly price range is a hypothesis. Use INR 999 per organization as one interview/testing scenario; billing and collections are outside this MVP. No willingness-to-pay evidence or conversion rate has been supplied.

## Operating economics

Provider list-price references checked on 01 December 2026:

| Cost | Evidence / limitation |
|---|---|
| Authentication | Clerk lists a free Hobby allowance of 50,000 monthly retained users per app. Confirm the selected OAuth/features and account entitlements before assuming a zero authentication invoice. [Clerk pricing](https://clerk.com/pricing) |
| Database | Atlas Flex lists USD 8–30 for 30 days, depending on operation usage. This is a pricing reference, not a change to the configured cluster or a proven capacity fit. [Atlas Flex costs](https://www.mongodb.com/docs/atlas/billing/atlas-flex-costs/) |
| Commercial hosting, later | Vercel Pro lists a USD 20 monthly platform fee with one deploying seat and USD 20 usage credit; overages/add-ons are extra. Deployment is deferred and no plan was purchased. [Vercel Pro pricing](https://vercel.com/docs/plans/pro-plan) |
| Embedded inference | The application makes no AI inference API calls. Users' external Claude costs remain their own; this does not make the entire product free to operate. |

That illustrative hosting/database combination is USD 28–50 monthly before authentication extras, domain/email, backups, overages, payment fees, taxes, support and acquisition. Real invoices, cluster tier/region and commercial capacity still need verification. The local ten-actor load measurement did not meet all latency targets; do not treat free/development configuration as production capacity evidence.

Illustrative arithmetic only: ten organizations at INR 999 produce INR 9,990 monthly revenue. Assuming **INR 90 per USD solely for this scenario**, USD 28–50 fixed infrastructure and INR 100 support per organization give INR 3,520–5,500 modeled cost and approximately 44.9%–64.8% contribution before the unmodeled costs above. The exchange rate, support effort, customer count, capacity fit and price are assumptions, not observed business results.

## Current proof and remaining gates

The codebase has persisted reconciliation, authorization, correction, retry/concurrency and browser evidence. Current results and limitations are in `docs/AUDIT_REMEDIATION_STATUS.md`; do not infer release completion from a checklist or synthetic MCP provenance.

Still needed for submission: actual Claude/reconnect acceptance; final readiness/security/usability evidence; reviewer access; the recorded demonstration and checked submission links; and the assignment's original instructions. Vercel and Git/GitHub execution are excluded from the current local task.

## Founder section — user input required

Provide the founder's name/role, relevant manufacturing/customer experience, prior work or achievements with supporting links, motivation for this problem and any customer evidence that can be shared. These facts have not been supplied and must not be invented. The original assignment PDF/form, video requirements and submission instructions are also missing.
