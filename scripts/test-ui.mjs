import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { spawn } from "node:child_process";
const runtime = parseEnv(readFileSync(".env.local", "utf8"));
const cleanup = parseEnv(readFileSync(".env.migration.local", "utf8"));
if (!runtime.CLERK_SECRET_KEY?.startsWith("sk_test_") || !runtime.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_")) throw new Error("UI tests require a Clerk development instance. Production identity provisioning is refused.");
if (!runtime.MONGODB_URI || !runtime.MONGODB_DB_NAME || !cleanup.MIGRATION_MONGODB_URI) throw new Error("UI tests require runtime and separate fixture-cleanup configuration.");
const env = { ...process.env, CLERK_SECRET_KEY: runtime.CLERK_SECRET_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: runtime.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
  TEST_RUNTIME_MONGODB_URI: runtime.MONGODB_URI, TEST_DB_NAME: runtime.MONGODB_DB_NAME, TEST_CLEANUP_MONGODB_URI: cleanup.MIGRATION_MONGODB_URI, NEXT_PUBLIC_APP_URL: "http://localhost:3000", PLAYWRIGHT_NO_COPY_PROMPT: "1" };
delete env.MIGRATION_MONGODB_URI;
const child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", ...process.argv.slice(2)], { env, stdio: "inherit" });
child.on("error", () => { console.error("Unable to launch UI tests."); process.exitCode = 1; });
child.on("exit", code => { process.exitCode = code ?? 1; });
