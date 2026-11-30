const names = ["NEXT_PUBLIC_APP_URL", "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY", "MONGODB_URI", "MONGODB_DB_NAME", "MCP_RESOURCE_URL", "WORKSHOP_SESSION_SECRET"];
let incomplete = false;
for (const name of names) {
  const present = Boolean(process.env[name]?.trim());
  console.log(`${name}: ${present ? "present (not verified)" : "missing"}`);
  if (!present) incomplete = true;
}
if (process.env.MIGRATION_MONGODB_URI) {
  console.error("Administrative database credentials must be excluded from the application environment.");
  incomplete = true;
}
process.exitCode = incomplete ? 1 : 0;
