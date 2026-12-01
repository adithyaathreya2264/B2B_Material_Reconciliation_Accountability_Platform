import { database } from "@/infrastructure/db/client";
import { getMcpResourceUrl, identityConfigured } from "@/infrastructure/config";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// This endpoint describes local runtime health. External acceptance gates are
// reported separately and never inferred from a successful database ping.
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!identityConfigured()) throw new Error("Configuration unavailable");
    getMcpResourceUrl();
    await Promise.race([
      (async () => { const { db } = await database(); await db.command({ ping: 1 }, { timeoutMS: 1500 }); })(),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Readiness timed out")), 2000); }),
    ]);
    return Response.json({ ready: true, scope: "LOCAL_RUNTIME", releaseAcceptance: "PENDING", checks: { configuration: true, restrictedDatabaseAndSchema: true }, externalOAuthAcceptance: "NOT_ESTABLISHED" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ready: false, scope: "LOCAL_RUNTIME", releaseAcceptance: "PENDING" }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "10" } });
  } finally { if (timer) clearTimeout(timer); }
}
