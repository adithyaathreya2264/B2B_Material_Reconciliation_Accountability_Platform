import { isClerkAuthInfo } from "@clerk/mcp-tools/next";
import type { Actor } from "@/modules/platform/model";
import { AppError } from "@/modules/platform/errors";
import { getMcpResourceUrl } from "../config";

export async function requireMcpActor(auth: Parameters<typeof isClerkAuthInfo>[0]): Promise<Extract<Actor, { kind: "MCP" }>> {
  if (!isClerkAuthInfo(auth) || auth.extra.auth?.tokenType !== "oauth_token" || !auth.extra.auth.clientId || !auth.extra.auth.subject || auth.resource?.toString() !== getMcpResourceUrl()) throw new AppError("AUTHENTICATION_REQUIRED", "A verified OAuth resource token is required.", 401);
  return resolveVerifiedGeneration();
}
async function resolveVerifiedGeneration(): Promise<Extract<Actor, { kind: "MCP" }>> {
  // The supported provider auth object has token ID, subject and client ID, but
  // no consent-generation identifier. A token ID or refresh issuance timestamp
  // must never silently reactivate a revoked grant. Activate a provider-backed
  // generation strategy only after its reconnect contract is explicitly decided
  // and verified. Shared business commands and grant revocation are implemented.
  throw new AppError("MCP_AUTHORIZATION_GENERATION_UNVERIFIED", "Business access is awaiting verified connection setup. Open the application's Claude integration settings.", 403);
}
