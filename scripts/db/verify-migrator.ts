import { MongoClient } from "mongodb";
import { verifyMigratorRole } from "../../src/infrastructure/db/pool";
const uri = process.env.MIGRATION_MONGODB_URI, name = process.env.MONGODB_DB_NAME;
if (!uri || !name || process.env.MONGODB_URI) throw new Error("Use .env.migration.local with migration credentials only.");
let client: MongoClient | undefined;
try {
  client = await new MongoClient(uri, { maxPoolSize: 1, serverSelectionTimeoutMS: 10000 }).connect();
  await verifyMigratorRole(client, name);
  console.log("Scoped migrator role verified: dbAdmin and readWrite on the application database only.");
} catch {
  console.error("Migrator verification failed. Configure dbAdmin and readWrite on reconciliation_app only; see docs/ATLAS_MIGRATOR_SETUP.md.");
  process.exitCode = 1;
} finally { await client?.close(); }
