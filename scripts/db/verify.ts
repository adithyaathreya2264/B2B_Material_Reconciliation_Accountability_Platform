import { MongoClient, Decimal128 } from "mongodb";
import { randomUUID } from "node:crypto";
import { inspectSchema } from "../../src/infrastructure/db/repositories/schema";
const uri = process.env.MONGODB_URI, name = process.env.MONGODB_DB_NAME;
if (!uri || !name || process.env.MIGRATION_MONGODB_URI) {
  console.error("Runtime verification requires MONGODB_URI and MONGODB_DB_NAME in .env.local, without migration credentials.");
  process.exit(1);
}
let client: MongoClient | undefined;
try {
  client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const roles = (await client.db("admin").command({ connectionStatus: 1 })).authInfo.authenticatedUserRoles as { role: string; db: string }[];
  if (!roles.length || roles.some(r => r.role !== "readWrite" || r.db !== name)) throw new Error("Runtime role must be readWrite on the application database only.");
  const db = client.db(name);
  const positions = db.collection<{ _id: string; outstandingTotal: Decimal128; [key: string]: unknown }>("challan_line_positions");
  const problems = await inspectSchema(db);
  if (problems.length) throw new Error(`Installed schema verification failed: ${problems.join("; ")}. Run the separate db:setup command.`);
  const session = client.startSession(), probeId = randomUUID();
  try {
    session.startTransaction({ readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
    await positions.insertOne({ _id: probeId, orgId: randomUUID(), challanId: randomUUID(), unit: "KG", dispatchedTotal: Decimal128.fromString("0.001"), acceptedTotal: Decimal128.fromString("0"), rejectedTotal: Decimal128.fromString("0"), outstandingTotal: Decimal128.fromString("0.001"), workshopAckQty: null, workshopClaimedTotal: Decimal128.fromString("0"), workshopPositionState: "UNKNOWN", projectionVersion: 1, updatedAt: new Date() }, { session });
    const stored = await positions.findOne({ _id: probeId }, { session });
    if (stored?.outstandingTotal.toString() !== "0.001") throw new Error("Exact decimal round trip failed.");
    await session.abortTransaction();
    if (await positions.findOne({ _id: probeId })) throw new Error("Transaction rollback verification failed.");
  } finally { if (session.inTransaction()) await session.abortTransaction(); await session.endSession(); }
  console.log("Runtime role, installed schema, exact Decimal128 round trip and transaction rollback verified.");
} catch (error) {
  console.error(error instanceof Error && error.name === "Error" ? error.message : "Runtime verification failed. Check Atlas credentials, database privileges and network access.");
  process.exitCode = 1;
} finally { await client?.close(); }
