# B2B Material Reconciliation & Accountability Platform

Material reconciliation between manufacturers and external workshops, with independent workshop reports, a human-confirmed material ledger and external Claude access through MCP.

**Status:** local material commands/APIs and manufacturer/workshop UI are implemented. Latest verification: 47 unit tests and 6 browser scenarios with real Clerk sessions passed, along with lint, TypeScript and production build; 13 API and 2 HTTP regressions also passed. See [UI workflow status](docs/UI_WORKFLOW_STATUS.md) for IMP-15–18 and [material workflow status](docs/MATERIAL_WORKFLOW_STATUS.md) for IMP-09–14. The restricted runtime user and installed schema are verified. Scoped migration-account setup, business MCP tools/grant revocation, verified statutory deadlines and release acceptance remain incomplete. Vercel is deferred until local completion; Git/GitHub are user-managed.

## Development

Use Node.js 24.11.0 (or a compatible 24.x release) and npm. Work from the repository root; the separate `clerk-nextjs` folder is not the main app. Install with `npm ci`. Clerk and restricted Atlas runtime configuration are in ignored `.env.local`. Run `npm run db:verify`, then `npm run dev` and open `http://localhost:3000`. Use the default localhost binding. The schema is already installed. Complete [migration account setup](docs/ATLAS_MIGRATOR_SETUP.md) in the separate ignored `.env.migration.local` before future schema setup runs.

Commands:

- `npm run lint` — static lint checks.
- `npm run typecheck` — strict TypeScript checks.
- `npm test` — deterministic domain/configuration tests.
- `npm run build` — production build.
- `npm run setup:check` — report missing environment variable names without values.
- `npm run db:verify` — verify restricted runtime role, schema, exact decimals and rollback.
- `npm run db:setup` — explicit administrative schema installation using `.env.migration.local`.
- `npm run db:verify:migrator` — enforce dbAdmin + readWrite on this database only; broad Atlas admin credentials are rejected by setup.
- `npm run test:foundation` — tenant isolation, role denial, validators/indexes, transactions, concurrency, numeric boundaries, onboarding and pool checks as app_runtime.
- `npm run test:integration` — material-workflow regressions as app_runtime. Both DB suites remove only their generated synthetic tenant rows using the separate cleanup connection.
- `npm run test:workflows` — extended material corrections, reconciliation, history and lifecycle checks against Atlas.
- `npm run test:api` — Request/response adapter contracts against Atlas with trusted test identity ports.
- `npm run test:http` — production workshop HTTP adapters and negative Clerk authentication against a running default `npm run dev` server on localhost:3000. All database suites use ownership-checked synthetic fixture cleanup.
- `npm run test:ui` — six browser scenarios against a running localhost:3000 app, using installed Chrome, a temporary Clerk development user and a separate workshop context. For final acceptance use `npm run build` then `npm run start`. Authentication state stays in memory and synthetic fixtures are ownership-checked before cleanup.
- `npm run check` — lint, typecheck, tests and production build.

The root redirects to `/dashboard`; unauthenticated users enter through Clerk. Onboarding creates an isolated organization. Manufacturer and workshop API writes share transactional application services. `/api/health` is liveness only; `/api/ready` remains unavailable while release verification is incomplete. `/mcp` still contains only the harmless OAuth-protected `connection_probe`; no business MCP tools are enabled. Workshop capabilities never grant manufacturer ledger write permission.

## Requirements and progress

Original specifications remain in [plan_docs](plan_docs/IMPLEMENTATION_PLAN.md), including [requirements](plan_docs/PRODUCT_REQUIREMENTS.md), [architecture](plan_docs/SYSTEM_ARCHITECTURE.md), [database](plan_docs/DATABASE_DESIGN.md), [MCP](plan_docs/MCP_SPECIFICATION.md), [security](plan_docs/SECURITY_PLAN.md) and [tests](plan_docs/TEST_PLAN.md). See [execution status](docs/EXECUTION_STATUS.md) for approved decisions and remaining work, and [verification evidence](docs/VERIFICATION.md) for checks actually run.

The application uses Next.js, strict TypeScript, Tailwind CSS, Clerk, the official MongoDB driver, MCP SDK v2 and exact scaled-integer domain arithmetic. No embedded AI inference is present. Never commit `.env.local`, raw tokens, workshop capability URLs or administrative database credentials.
