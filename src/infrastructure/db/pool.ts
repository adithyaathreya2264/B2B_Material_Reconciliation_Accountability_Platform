import { MongoClient, type MongoClientOptions } from "mongodb";
import { ConfigurationError } from "../config";
export const POOL_OPTIONS: Readonly<MongoClientOptions> = Object.freeze({
  maxPoolSize: 5, minPoolSize: 0, maxConnecting: 2, maxIdleTimeMS: 60000,
  waitQueueTimeoutMS: 5000, serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 5000, socketTimeoutMS: 15000, retryWrites: true, ignoreUndefined: true,
});
export async function verifyRuntimeRole(client: MongoClient, databaseName: string) {
  const status = await client.db("admin").command({ connectionStatus: 1 });
  const roles = status.authInfo.authenticatedUserRoles as { role: string; db: string }[];
  if (!roles.length || roles.some(r => r.role !== "readWrite" || r.db !== databaseName)) throw new ConfigurationError();
}
export async function verifyMigratorRole(client: MongoClient, databaseName: string) {
  const status = await client.db("admin").command({ connectionStatus: 1 });
  const roles = status.authInfo.authenticatedUserRoles as { role: string; db: string }[];
  const names = new Set(roles.map(r => r.role));
  if (roles.length !== 2 || !names.has("dbAdmin") || !names.has("readWrite") || roles.some(r => r.db !== databaseName)) throw new ConfigurationError();
}
export class RuntimePool {
  private connection: Promise<MongoClient> | undefined;
  get(uri: string, verify: (client: MongoClient) => Promise<void>): Promise<MongoClient> {
    if (!this.connection) {
      let client: MongoClient;
      try { client = new MongoClient(uri, POOL_OPTIONS); }
      catch { return Promise.reject(new ConfigurationError()); }
      this.connection = client.connect().then(async connected => {
        await verify(connected); return connected;
      }).catch(async () => {
        this.connection = undefined;
        await client.close().catch(() => undefined);
        throw new ConfigurationError();
      });
    }
    return this.connection;
  }
  async close() {
    const current = this.connection;
    this.connection = undefined;
    if (current) await (await current.catch(() => null))?.close();
  }
}
