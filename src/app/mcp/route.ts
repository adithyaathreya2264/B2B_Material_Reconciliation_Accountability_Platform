import { isClerkAuthInfo, withClerkMcpAuth } from "@clerk/mcp-tools/next";
import { createMcpHandler } from "mcp-handler";
import { mcpOptions } from "@/infrastructure/mcp/options";
import { unavailable } from "@/infrastructure/http/unavailable";
import { ConfigurationError } from "@/infrastructure/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Phase-one connectivity probe: no business records, tenant access or writes.
const probe = createMcpHandler((server) => {
  server.registerTool("connection_probe", {
    description: "Verify authenticated connectivity. Does not read or modify material records.",
  }, async (ctx) => {
    if (!isClerkAuthInfo(ctx.http?.authInfo)) {
      return { isError: true, content: [{ type: "text", text: "Authentication required." }] };
    }
    return { content: [{ type: "text", text: JSON.stringify({ connected: true, businessToolsEnabled: false }) }] };
  });
});

async function handler(request: Request) {
  try { return await withClerkMcpAuth(probe, mcpOptions())(request); }
  catch (error) {
    if (error instanceof ConfigurationError) return unavailable();
    // Do not log provider exceptions: they may contain credentials or payloads.
    return Response.json({ error: { code: "INTERNAL_ERROR", message: "Unable to process request." } }, { status: 500 });
  }
}
export { handler as GET, handler as POST, handler as DELETE };
