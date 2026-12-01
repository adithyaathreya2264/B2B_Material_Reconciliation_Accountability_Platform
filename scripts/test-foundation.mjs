import { readFileSync, mkdirSync } from "node:fs";
import { parseEnv } from "node:util";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
const runtime = parseEnv(readFileSync(".env.local", "utf8"));
const migration = parseEnv(readFileSync(".env.migration.local", "utf8"));
if (!runtime.MONGODB_URI || !runtime.MONGODB_DB_NAME || !migration.MIGRATION_MONGODB_URI) {
  throw new Error("Foundation tests need the runtime environment and separate fixture-cleanup connection.");
}
const env = { ...process.env, TEST_RUNTIME_MONGODB_URI: runtime.MONGODB_URI, TEST_DB_NAME: runtime.MONGODB_DB_NAME,
  TEST_CLEANUP_MONGODB_URI: migration.MIGRATION_MONGODB_URI, NEXT_PUBLIC_APP_URL: "http://localhost:3000", WORKSHOP_SESSION_SECRET: randomBytes(48).toString("base64url") };
delete env.MIGRATION_MONGODB_URI;
mkdirSync("docs/evidence", { recursive: true });
const mode = process.argv[2] ?? "foundation";
const suites = { restart: ["tests/restart.integration.test.ts", "restart-tests"], reporting: ["tests/reporting.integration.test.ts", "reporting-tests"], mcp: ["tests/mcp-business.integration.test.ts", "mcp-business-tests"], foundation: ["tests/foundation.integration.test.ts", "foundation-tests"], regression: ["tests/platform.integration.test.ts", "platform-tests"], api: ["tests/material-api.integration.test.ts", "material-api-tests"], workflows: ["tests/material-workflows.integration.test.ts", "material-workflow-tests"], http: ["tests/workshop-http.integration.test.ts", "workshop-http-tests"] };
if (!suites[mode]) throw new Error("Unknown database test suite.");
const [file, label] = suites[mode];
const filters = process.argv.slice(3);
const output = `docs/evidence/${label}${filters.length ? "-targeted" : ""}.json`;
const child = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", file, ...filters, "--reporter=default", "--reporter=json", `--outputFile=${output}`], { env, stdio: "inherit" });
child.on("error", () => { console.error("Unable to start foundation tests."); process.exitCode = 1; });
child.on("exit", code => { process.exitCode = code ?? 1; });
