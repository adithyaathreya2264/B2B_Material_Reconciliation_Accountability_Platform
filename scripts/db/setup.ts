import { MongoClient } from "mongodb";
import { installSchema } from "./schema";
import { verifyMigratorRole } from "../../src/infrastructure/db/pool";
import { ConfigurationError } from "../../src/infrastructure/config";
const uri = process.env.MIGRATION_MONGODB_URI;
const name = process.env.MONGODB_DB_NAME;
if (!uri || !name || process.env.MONGODB_URI) throw new Error("Use the separate migration environment with MIGRATION_MONGODB_URI and MONGODB_DB_NAME only.");
const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 10000 });
try {
  await client.connect();
  await verifyMigratorRole(client, name);
  await installSchema(client.db(name));
  console.log("Schema validators and indexes installed successfully.");
} catch (e) {
  console.error(e instanceof ConfigurationError ? "Schema setup requires a separate migrator user with only dbAdmin and readWrite on the application database. See docs/ATLAS_MIGRATOR_SETUP.md." : "Schema setup failed. Check the administrative environment and Atlas connectivity.");
  process.exitCode = 1;
} finally { await client.close(); }
