<p align="center">
  <img src="public/readme/logo.svg" alt="Material Accountability logo" width="64" height="64" />
</p>

# B2B Material Reconciliation & Accountability Platform

**Every piece accounted for.**

A shared material record for manufacturers and external workshops: track dispatches, compare independent statements, confirm physical returns, and resolve differences with a traceable history.

> **Project status:** Core manufacturer and workshop workflows are implemented and verified locally. Six MCP business tools are implemented and integration-tested, but live Claude business access remains blocked pending verified OAuth authorization-generation and reconnect behavior. Vercel deployment is deferred.

## Project overview

Materials sent for plating, machining, fabrication or other external processing often move through paper challans, spreadsheets and informal messages. Partial returns and rejected goods make it difficult to establish what is still outside, what has physically returned and which counts disagree.

This platform keeps two independent sources of evidence:

- **Manufacturer-confirmed records:** dispatches, accepted physical returns and physically returned rejects.
- **Workshop-reported records:** quantities received, return shipments and reasoned corrections.

The reconciliation engine compares them without treating a workshop claim as a confirmed receipt. Differences remain visible until supporting evidence resolves them; an investigation note alone does not reconcile a shortage.

**Target users:** manufacturers, material controllers, operations teams and their external processing partners. Manufacturers use an authenticated workspace. Workshop operators use a scoped shared link without creating an account.

## Live demo

The application currently runs locally; no hosted application or demonstration video is published here.

| Entry point | Address | Access |
|---|---|---|
| Manufacturer application | [localhost:3000](http://localhost:3000) | Clerk sign-in, then organization onboarding |
| MCP endpoint | [localhost:3000/mcp](http://localhost:3000/mcp) | OAuth-protected protocol endpoint; business activation pending |
| Workshop portal | Link generated from a confirmed challan | No separate port, account or role switch |

To try the workshop experience, confirm a dispatch, choose **Create workshop link**, and open that link in a private browser window. Treat the link as a credential; do not publish it in issues or screenshots.

A remote Claude connector cannot reach this localhost endpoint. It requires a configured, reachable HTTPS endpoint and completed provider authorization acceptance.

## Key features

- **Human-confirmed dispatches:** create incomplete drafts, review material lines and explicitly confirm dispatch. Challan references are unique per organization and Indian financial year when confirmed.
- **Independent workshop participation:** acknowledge actual received quantities, report repeated partial returns, and append corrections through expiring, revocable links.
- **Physical receipt accounting:** accepted goods and physically returned rejects reduce outstanding material. Workshop reports alone do not.
- **Evidence-based reconciliation:** distinguish pending shipments, incomplete counts, disputed shortages, matched reports and explained differences.
- **Controlled corrections:** append receipt, dispatch and metadata corrections with reasons. Allocate or unlink a whole receipt without creating another physical movement.
- **Lifecycle controls:** close only reconciled challans; reopen for documented review. Earlier statements, corrections and lifecycle events remain in history.
- **Operational reporting:** outstanding values, independent matching ratios, workshop summaries, action queues, discrepancies and paginated registers.
- **Versioned deadline monitoring:** separate expected-return targets from supported statutory assessments, retain historical lateness and flag ambiguous evidence for review.
- **Exact values:** whole-number PCS, KG precision up to three decimals, exact monetary arithmetic, and explicit distinctions between unknown values and known zero.
- **Responsive interface:** Figtree typography, tabular numerals, accessible confirmation dialogs, reduced-motion support and a mobile-first workshop portal.
- **Claude/MCP preparation:** six structured tools for draft creation and current-record reads, with local capability and revocation enforcement. Live activation is separately gated.

### Reconciliation in practice

For a dispatch of **500 PCS**, a workshop reports returning **350 PCS**. The manufacturer physically receives **300 accepted + 20 rejected = 320 PCS**.

| Position | Quantity |
|---|---:|
| Confirmed physical outstanding | 180 PCS |
| Workshop-reported remaining, after acknowledging 500 PCS | 150 PCS |
| Difference after completed inspection | 30 PCS |

A later linked receipt of 30 PCS reconciles that return report and leaves 150 PCS outstanding. With a known material value of ₹150 per piece, the 30-piece difference represents **₹4,500 estimated exposure**. This exposure overlaps the outstanding material value; it must not be added to it as a separate total.

## Screenshots

Captured from local acceptance workflows using fictional records. The previews are cropped from actual application screenshots; no demonstration values were inserted into the interface.

### Manufacturer dashboard

Operational metrics, workshop exposure and current reconciliation, with links to the underlying records.

![Manufacturer dashboard with material values, action center and workshop exposure chart](public/readme/dashboard.png)

### Material reconciliation

Manufacturer-confirmed and workshop-reported quantities remain separate. The example shows 180 PCS outstanding and a 30 PCS disputed difference after inspection.

![Challan reconciliation showing separate physical and reported material positions](public/readme/reconciliation.png)

### Workshop portal

A narrow-screen shared record for acknowledgements and returns. Manufacturer valuations and internal notes are excluded.

<img src="public/readme/workshop-portal.png" alt="Mobile workshop portal with independent material reports and submission history" width="390" />

## System architecture

```mermaid
flowchart TD
    M[Manufacturer browser] -->|Clerk session| WEB[Next.js application]
    W[Workshop browser] -->|Scoped link exchange and session| WEB
    WEB --> API[REST route handlers]
    API --> SERVICES[Authorized application services]
    SERVICES --> ENGINE[Deterministic reconciliation and deadline policies]
    SERVICES --> REPO[Tenant-scoped repositories]
    REPO --> DB[(MongoDB Atlas)]
    CLERK[Clerk] -->|Identity verification| WEB
    CLAUDE[External Claude client] -.->|OAuth: activation pending| MCP[MCP HTTP adapter]
    MCP -.->|Verified business actor required| SERVICES
    SERVICES -->|One transaction| EVENTS[Evidence, projections, audit and idempotency results]
    EVENTS --> DB
```

The web application and MCP adapter share application services. Authorization and tenant scope are checked on the server. Confirmed commands commit source evidence, current projections, audit events and idempotency results together in MongoDB transactions.

Claude is an external client. There is no embedded AI inference service, and MCP does not expose a command to confirm dispatch or record a manufacturer receipt.

### Application workflow

1. Sign in as a manufacturer and create an organization.
2. Register a workshop and save a delivery-challan draft.
3. Review the draft and explicitly confirm dispatch.
4. Generate a workshop link; the workshop independently acknowledges material and reports return shipments.
5. Record actual physical receipts and associate them with the relevant reports.
6. Complete inspections, investigate differences and append corrections when needed.
7. Receive remaining material, reconcile independent evidence and close the challan.

**Physical outstanding = confirmed dispatch − accepted physical returns − physically returned rejects.** A claimed return, an explanation or an unverified scrap claim does not independently reduce that balance.

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 App Router, React 19, strict TypeScript |
| Design system | Tailwind CSS 4, semantic CSS tokens, Figtree through `next/font/google` |
| Interaction and visualization | Motion for React, Recharts, Lucide React |
| Backend | Next.js route handlers, shared TypeScript application services, Zod validation |
| Database | MongoDB Atlas 8.x, official MongoDB driver, transactions, validators and indexes |
| Authentication | Clerk for manufacturers; scoped capability links and signed sessions for workshops |
| MCP | MCP SDK v2, `mcp-handler`, Clerk MCP tools and OAuth resource checks |
| Verification | Vitest, Playwright, ESLint, TypeScript |
| Runtime | Node.js 24.11–24.x and npm |
| Deployment target | Vercel, deferred; local execution is currently supported |

Figtree is downloaded during the build and self-hosted by Next.js. Visitors do not need to request the font from Google.

## Getting started

### Prerequisites

- Node.js **24.11 or newer within 24.x** and npm.
- A MongoDB Atlas deployment supporting MongoDB 8 transactions and client bulk writes.
- A Clerk development application with publishable and secret keys.
- Network access to the configured Atlas and Clerk services. The initial font build also needs access to Google Fonts.
- Chrome for the configured browser test suite.

Use the repository root. The separate `clerk-nextjs/` directory is an unused starter, not the application entry point.

### 1. Install dependencies

Obtain the source, open a terminal in its root directory, then run:

```powershell
npm ci
```

### 2. Configure the runtime environment

For a fresh checkout without an existing local environment file:

```powershell
Copy-Item .env.example .env.local
```

Fill in `.env.local`:

```dotenv
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
MONGODB_URI=
MONGODB_DB_NAME=reconciliation_app
MCP_RESOURCE_URL=http://localhost:3000/mcp
WORKSHOP_SESSION_SECRET=
WORKSHOP_LINK_TTL_SECONDS=2592000
BUSINESS_TIMEZONE=Asia/Kolkata
```

| Variable | Configuration |
|---|---|
| `NEXT_PUBLIC_APP_URL` | Canonical application origin; use `http://localhost:3000` locally |
| Clerk keys | Matching development publishable and secret keys from the same Clerk instance |
| `MONGODB_URI` | Runtime connection with `readWrite` on `reconciliation_app` only |
| `MONGODB_DB_NAME` | Application database name |
| `MCP_RESOURCE_URL` | Exact resource URL, aligned with the application origin |
| `WORKSHOP_SESSION_SECRET` | Cryptographically random server-only secret of at least 43 characters (for example, 32 random bytes encoded as base64url) |
| `WORKSHOP_LINK_TTL_SECONDS` | Template value; the server policy enforces links of up to 30 days, rather than reading this as a runtime override |
| `BUSINESS_TIMEZONE` | Template value; the implementation uses Asia/Kolkata for business dates |

Keep credentials in ignored environment files. Do not add migration credentials to the Next.js runtime. Clerk authentication methods and password/verification requirements are configured in the Clerk Dashboard; the workshop portal does not require a Clerk account.

### 3. Initialize a new database

If the database schema is already installed, proceed to verification below. For a new database, create a separate scoped migrator with `dbAdmin` and `readWrite` on the application database only. Broad Atlas administrator credentials are rejected.

Create `.env.migration.local` with:

```dotenv
MIGRATION_MONGODB_URI=
MONGODB_DB_NAME=reconciliation_app
```

Then install validators and indexes:

```powershell
npm run db:verify:migrator
npm run db:setup
```

The setup installs schema objects without dropping collections. Do not place `MONGODB_URI` in the migration environment or substitute the migration account for runtime access.

### 4. Verify and run

```powershell
npm run setup:check
npm run db:verify
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Sign in, complete organization onboarding, register a workshop and create the first draft.

Use the canonical hostname consistently. Switching between `localhost` and `127.0.0.1` can interfere with origin checks and development sessions.

For a production-mode local preview, stop the dev server first:

```powershell
npm run build
npm run start
```

Both development and build commands explicitly use webpack. No deployment is performed by these commands.

## Claude & MCP integration

### Current availability

The HTTP adapter registers six business tools and a harmless `connection_probe`. Shared business services, capability enforcement, idempotent draft creation and local revocation have integration coverage.

**Live business activation currently fails closed** with `MCP_AUTHORIZATION_GENERATION_UNVERIFIED`. Provider authorization-generation binding and safe reconnect behavior must be established before an external Claude client can use the business tools. A successful discovery response or connection probe does not establish that acceptance.

### Connection process, once activation is ready

1. Create the manufacturer organization and register the intended workshops in the web application.
2. Make the application available at an authorized HTTPS origin and configure the exact MCP resource URL. Remote Claude cannot connect directly to localhost.
3. Complete the provider authorization-generation/reconnect implementation and verification. Keep the business gate closed until this succeeds.
4. In Claude, add the canonical MCP endpoint through its supported connector flow. Sign in with the same Clerk identity used for the manufacturer workspace and review the actual consent request.
5. Test workshop discovery, persistent draft creation, fresh record reads, disconnect and reconnect. Previously revoked credentials must remain denied.

### Implemented business tools

| Tool | Purpose |
|---|---|
| `list_workshops` | Read a bounded page of authorized processing partners |
| `create_challan_draft` | Persist an editable, unconfirmed draft with a stable operation UUID |
| `get_challan_details` | Read a challan's current physical and independent reported positions |
| `list_outstanding_materials` | Read outstanding balances by workshop, material and unit |
| `list_discrepancies` | Read discrepancies and investigation states without combining overlapping exposure |
| `list_upcoming_deadlines` | Read deadline assessments, policy/basis information and retained lateness |

These tools are implemented; their live availability remains subject to the activation gate above.

### Example prompts

**Prepare a draft for review:**

> List my registered workshops. Extract the attached delivery challan into an editable draft. Leave uncertain fields unset and ask me to choose if the workshop is ambiguous. Generate one UUID operationId and reuse it for retries. Return the app review link; do not confirm dispatch.

**Review current material exposure:**

> Show outstanding materials and discrepancies by workshop and unit. Separate manufacturer-confirmed physical receipts from workshop statements. Keep unknown values explicit and include links to the underlying records.

**Review deadlines:**

> Show upcoming and overdue assessments, distinguishing operational targets from statutory monitoring. Include the recorded basis and flag cases requiring review.

Documents uploaded to Claude are handled by the user's external AI provider. Extracted data remains a draft until a human reviews and confirms it in the web application.

## Project structure

```text
.
├── src/
│   ├── app/                   # Pages, REST routes, MCP and workshop entry points
│   ├── components/            # Shell, forms, charts and shared UI
│   ├── modules/               # Platform, material and reconciliation rules
│   └── infrastructure/        # Auth, HTTP, MongoDB repositories and MCP adapters
├── scripts/
│   ├── db/                    # Schema installation and role verification
│   ├── test-foundation.mjs    # Scoped Atlas integration suite launcher
│   └── test-ui.mjs            # Clerk/Playwright suite launcher
├── tests/
│   ├── e2e/                   # Browser workflows
│   └── helpers/               # Owned fixtures and cleanup utilities
├── public/readme/             # Logo and curated README screenshots
├── docs/                      # Local runbooks, audit records and test evidence
├── plan_docs/                 # Product and technical requirements
├── .env.example               # Runtime variable template without credentials
├── package.json
└── README.md
```

## Testing and security

### Development checks

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

`npm run check` runs all four. The default unit command intentionally skips network integration suites; it is not proof that Atlas or provider acceptance passed.

### Integration suites

| Command | Coverage |
|---|---|
| `npm run test:foundation` | Roles, schema/indexes, tenant boundaries, transactions and concurrency |
| `npm run test:integration` | Original persisted platform regressions |
| `npm run test:workflows` | Material reconciliation, corrections, matching and lifecycle |
| `npm run test:api` | API contracts and application-service integration |
| `npm run test:mcp` | Six shared business tools, capability checks, replay and local revocation |
| `npm run test:http` | Workshop HTTP flows and authentication negatives; requires a running local server |
| `npm run test:ui` | Full browser suite, including provider-specific OAuth checks |
| `npm run test:reporting` | Reporting correctness and the larger performance workload |

Atlas suites need `.env.local` and the separate `.env.migration.local` fixture-cleanup connection. Browser suites require matching Clerk development keys and a local server on port 3000. Fixtures use ownership-checked cleanup; do not point these suites at a real customer workspace. Reporting stress creates ten temporary tenants with 1,000 challans each.

To run core UI, responsive typography and browser security checks without the separately gated OAuth-provider fixture:

```powershell
node scripts/test-ui.mjs --grep "E2E-|Frontend|SEC:"
```

Prefer the production-mode local server for browser acceptance, with the dev server stopped. The full OAuth fixture and actual Claude consent remain separate acceptance work.

Recent local verification includes **66 unit tests**, the six main business browser scenarios, responsive/public-auth/security cases, and **three MCP business regressions**. The Figtree follow-up passed both targeted frontend browser scenarios, lint, TypeScript and production build. These results do not establish deployed release acceptance. Some measured Atlas p95 targets remain unmet; no production capacity claim is made.

### Security and data integrity

- **Tenant isolation:** authenticated manufacturer membership and organization scope are enforced in server services and repositories.
- **Least privilege:** runtime and migration database accounts are separate and restricted to the application database.
- **Workshop privacy:** grants are scoped, expiring and revocable. Shared responses exclude internal valuations, private notes and unrelated records. Representative names are self-declared.
- **Transaction integrity:** source evidence, current projections, audit entries and idempotency results commit together. Failed commands roll back.
- **Safe retries and concurrency:** stable operation IDs prevent duplicate commits; revision conflicts require explicit reload/review. Authorization is rechecked for replay and revoked access remains denied.
- **Exact accounting:** scaled-integer/Decimal128 handling avoids floating-point balance arithmetic. Units and unknown values stay distinct.
- **Retained evidence:** corrections append history rather than silently rewriting confirmed movements. Explanations do not substitute for reconciled quantities.
- **HTTP protections:** origin/content validation, bounded requests, rate limits, nonce-based CSP, private-response caching controls and sanitized operational logs.

`GET /api/health` reports liveness. `GET /api/ready` checks local configuration, restricted database access and installed schema while reporting external/release acceptance separately. A cold connection can briefly return 503; local readiness does not mean Claude activation or deployment is complete.
