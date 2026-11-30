import { createClerkClient } from "@clerk/backend";
import { MongoClient } from "mongodb";
import { cleanupFixtureTenants } from "./fixture-cleanup";
export async function cleanupUiIdentity(userId: string, run: string) {
  if (!process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") || !/^[\da-f-]{36}$/.test(run) || !userId.startsWith("user_")) throw new Error("UI cleanup requires an owned development fixture.");
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY }), user = await clerk.users.getUser(userId);
  if (user.privateMetadata.fixtureRun !== run || user.emailAddresses.length !== 1 || user.emailAddresses[0].emailAddress !== `mrap-${run}+clerk_test@example.com`) throw new Error("Synthetic identity ownership check failed; cleanup refused.");
  const dbClient = await new MongoClient(process.env.TEST_RUNTIME_MONGODB_URI!).connect();
  try {
    const db = dbClient.db(process.env.TEST_DB_NAME), users = await db.collection("users").find({ identitySubject: userId }).toArray();
    const ids = new Set(users.map(u => String(u._id))), memberships = await db.collection("memberships").find({ userId: { $in: [...ids] } }).toArray();
    const orgs = new Set(memberships.map(m => String(m.orgId)));
    if (users.length) {
      const host = Buffer.from(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY!.slice(8), "base64").toString().replace(/\$$/, "");
      if (users.some(u => u.identityIssuer !== `https://${host}`)) throw new Error("Identity issuer mismatch; cleanup refused.");
      await cleanupFixtureTenants(process.env.TEST_CLEANUP_MONGODB_URI!, process.env.TEST_DB_NAME!, orgs, ids, `https://${host}`, `ui:${run}:`, new Set([userId]));
    }
  } finally { await dbClient.close(); }
  await clerk.users.deleteUser(userId);
}
