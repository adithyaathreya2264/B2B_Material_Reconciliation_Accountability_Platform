import { isClerkAuthInfo, withClerkMcpAuth, McpTokenVerificationError, type ClerkOAuthClient } from "@clerk/mcp-tools/next";
import { clerkClient } from "@clerk/nextjs/server";
import { createMcpHandler } from "mcp-handler";
import { mcpOptions } from "@/infrastructure/mcp/options";
import { unavailable } from "@/infrastructure/http/unavailable";
import { ConfigurationError, getMcpResourceUrl } from "@/infrastructure/config";
import { registerBusinessTools } from "@/infrastructure/mcp/register";
import { mcpBusinessActivation } from "@/infrastructure/mcp/authorization";
import { boundedBody, errorResponse } from "@/infrastructure/http/api";
import { observeRequest, recordOutcome } from "@/infrastructure/http/observability";
import { platform } from "@/infrastructure/auth";
import { consumeLimit } from "@/infrastructure/db/repositories/platform";
import { sourceLimitKey } from "@/infrastructure/http/source-limit";
import { AppError } from "@/modules/platform/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const probe = createMcpHandler((server) => {
  registerBusinessTools(server);
  server.registerTool("connection_probe", {
    description: "Verify authenticated connectivity. Does not read or modify material records.",
  }, async (ctx) => {
    if (!isClerkAuthInfo(ctx.http?.authInfo)) {
      return { isError: true, content: [{ type: "text", text: "Authentication required." }] };
    }
    return { content: [{ type: "text", text: JSON.stringify({ connected: true, ...mcpBusinessActivation }) }] };
  });
});

async function handler(request: Request) { return observeRequest(request, async () => {
  try {
    const options = mcpOptions();
    const safeClient: ClerkOAuthClient = { async authenticateRequest(req, verificationOptions) {
      try {
        const state = await (await clerkClient()).authenticateRequest(req, verificationOptions);
        return state.isAuthenticated ? state : { isAuthenticated: false, reason: state.reason, message: "The OAuth resource token could not be verified." };
      } catch { throw new McpTokenVerificationError("provider_unavailable", "Authorization verification is unavailable.", { status: 503 }); }
    } };
    // Anonymous discovery must get its SDK Bearer challenge without waiting for
    // Atlas, schema initialization, rate-limit writes or a streamed request body.
    const authenticated = async (verifiedRequest: Request) => {
      if (verifiedRequest.method === "POST") verifiedRequest = Object.assign(new Request(verifiedRequest.url, { method: verifiedRequest.method, headers: verifiedRequest.headers, body: await boundedBody(verifiedRequest), signal: verifiedRequest.signal }), { auth: Reflect.get(verifiedRequest, "auth") });
      const service = await platform();
      if (!await consumeLimit(service.db, `mcp-source:${sourceLimitKey(verifiedRequest)}`, 120, 60) || !await consumeLimit(service.db, "mcp-global", 1200, 60)) throw new AppError("RATE_LIMITED", "Too many connector requests. Retry shortly.", 429);
      return probe(verifiedRequest);
    };
    const result = await withClerkMcpAuth(authenticated, { resourceUrl: getMcpResourceUrl(), requiredScopes: options.requiredScopes, discoverable: false, clerkClient: safeClient, onAuthFailure() { recordOutcome("MCP_AUTHENTICATION_DENIED"); } })(request);
    result.headers.set("Cache-Control", "no-store");
    if (result.ok) recordOutcome("OK");
    return result;
  }
  catch (error) {
    if (error instanceof ConfigurationError) return unavailable();
    // Do not log provider exceptions: they may contain credentials or payloads.
    return errorResponse(error);
  }
}); }
export { handler as GET, handler as POST, handler as DELETE };
