import { MongoClient } from "mongodb";
let client;
try {
  client = new MongoClient(process.env.MONGODB_URI ?? "", { serverSelectionTimeoutMS: 8000, maxPoolSize: 1 });
  await client.connect();
  await client.db(process.env.MONGODB_DB_NAME).command({ ping: 1 });
  const hello = await client.db("admin").command({ hello: 1 });
  const status = await client.db("admin").command({ connectionStatus: 1 });
  console.log(JSON.stringify({ mongoConnected: true, replicaSet: Boolean(hello.setName), roles: status.authInfo.authenticatedUserRoles.map(x => x.role) }));
} catch (e) {
  console.log(JSON.stringify({ mongoConnected: false, errorType: e.name, errorCode: e.code ?? null }));
  process.exitCode = 1;
} finally { await client?.close(); }
try {
  const response = await fetch("https://api.clerk.com/v1/instance", {
    headers: { Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}` }, signal: AbortSignal.timeout(10000),
  });
  console.log(JSON.stringify({ clerkApiVerified: response.ok, status: response.status }));
  if (!response.ok) process.exitCode = 1;
} catch { console.log(JSON.stringify({ clerkApiVerified: false, networkError: true })); process.exitCode = 1; }
