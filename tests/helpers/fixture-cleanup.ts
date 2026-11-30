import { MongoClient } from "mongodb";
import { collectionDefinitions } from "../../src/infrastructure/db/schema-manifest";
import { entityId } from "../../src/infrastructure/db/repositories/guards";

export async function cleanupFixtureTenants(uri: string, dbName: string, orgIds: Set<string>, userIds: Set<string>, issuer: string, subjectPrefix: string, ownedSubjects?: ReadonlySet<string>) {
  if (!orgIds.size) return;
  for (const id of [...orgIds, ...userIds]) entityId.parse(id);
  if (!subjectPrefix.includes(":")) throw new Error("Cleanup requires a generated fixture identity prefix.");
  const client = new MongoClient(uri, { maxPoolSize: 1, serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect(); const db = client.db(dbName);
    const users = await db.collection<{ _id: string; identityIssuer: string; identitySubject: string }>("users").find({ _id: { $in: [...userIds] } }).toArray();
    if (users.length !== userIds.size || users.some(u => u.identityIssuer !== issuer || !(u.identitySubject.startsWith(subjectPrefix) || ownedSubjects?.has(u.identitySubject)))) throw new Error("Fixture ownership verification failed; cleanup refused.");
    for (const orgId of orgIds) {
      const membership = await db.collection("memberships").findOne({ orgId, userId: { $in: [...userIds] } });
      if (!membership) throw new Error("Fixture tenant ownership verification failed; cleanup refused.");
    }
    for (const spec of collectionDefinitions()) {
      if (spec.name === "users") continue;
      if (!["platform_schema", "rate_limits"].includes(spec.name)) await db.collection(spec.name).deleteMany({ orgId: { $in: [...orgIds] } });
    }
    await db.collection<{ _id: string }>("users").deleteMany({ _id: { $in: [...userIds] } });
  } finally { await client.close(); }
}
