import "server-only";
import { ConfigurationError } from "../config";
import { schemaInstalled } from "./repositories/platform";
import { RuntimePool, verifyRuntimeRole } from "./pool";

const globalPool = globalThis as typeof globalThis & { mrapRuntimePool?: RuntimePool };
const pool = globalPool.mrapRuntimePool ??= new RuntimePool();

export async function database() {
  const uri = process.env.MONGODB_URI;
  const name = process.env.MONGODB_DB_NAME;
  if (!uri || !name || process.env.MIGRATION_MONGODB_URI) throw new ConfigurationError();
  const client = await pool.get(uri, async connected => {
    await verifyRuntimeRole(connected, name);
    if (!await schemaInstalled(connected.db(name))) throw new ConfigurationError();
  });
  return { client, db: client.db(name) };
}
