import { createClerkClient } from "@clerk/backend";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { cleanupUiIdentity } from "../tests/helpers/ui-cleanup";
const env = parseEnv(readFileSync(".env.local", "utf8")), migration = parseEnv(readFileSync(".env.migration.local", "utf8"));
Object.assign(process.env, { CLERK_SECRET_KEY: env.CLERK_SECRET_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, TEST_RUNTIME_MONGODB_URI: env.MONGODB_URI, TEST_DB_NAME: env.MONGODB_DB_NAME, TEST_CLEANUP_MONGODB_URI: migration.MIGRATION_MONGODB_URI });
if (!env.CLERK_SECRET_KEY?.startsWith("sk_test_")) throw new Error("Development fixtures only.");
const clerk = createClerkClient({ secretKey: env.CLERK_SECRET_KEY });
let count = 0;
for (let offset = 0; ; offset += 100) {
  const users = await clerk.users.getUserList({ limit: 100, offset });
  const owned = users.data.filter(u => typeof u.privateMetadata.fixtureRun === "string" && /^[\da-f-]{36}$/.test(u.privateMetadata.fixtureRun) && u.emailAddresses.length === 1 && u.emailAddresses[0].emailAddress === `mrap-${u.privateMetadata.fixtureRun}+clerk_test@example.com`);
  for (const user of owned) { await cleanupUiIdentity(user.id, user.privateMetadata.fixtureRun as string); count++; }
  // Deleting shifts the next page, so restart enumeration after removing owned rows.
  if (owned.length) { offset = -100; continue; }
  if (users.data.length < 100) break;
}
console.log(`Removed ${count} ownership-verified synthetic UI identities and their fixture rows.`);
