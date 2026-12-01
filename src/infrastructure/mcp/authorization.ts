import { isClerkAuthInfo } from "@clerk/mcp-tools/next";
import type { Actor } from "@/modules/platform/model";
import { AppError } from "@/modules/platform/errors";
import { getApplicationOrigin, getMcpResourceUrl, ConfigurationError } from "../config";
import { parsePublishableKey } from "@clerk/shared/keys";
import { digest } from "@/modules/platform/service";
import { resolveMcpConnection, type VerifiedMcpCredential } from "@/modules/platform/mcp-connections";

type ResolveConnection = (credential: VerifiedMcpCredential) => Promise<Extract<Actor, { kind: "MCP" }>>;
export async function requireMcpActor(auth: Parameters<typeof isClerkAuthInfo>[0], resolve: ResolveConnection = resolveConnection): Promise<Extract<Actor, { kind: "MCP" }>> {
  const resource = getMcpResourceUrl();
  // Clerk MCP tools 1.0 audience-checks the token before branding AuthInfo, then
  // attaches resourceMetadataUrl. Its standard converter does not set resource.
  // Require that middleware binding as well as private SDK provenance; a client
  // claim, arbitrary copied object or metadata URL alone is never sufficient.
  const metadataUrl = new URL(`/.well-known/oauth-protected-resource${new URL(resource).pathname}`, resource).href;
  const metadataBinding: unknown = auth ? Reflect.get(auth, "resourceMetadataUrl") : undefined;
  if (!isClerkAuthInfo(auth) || auth.extra.auth?.tokenType !== "oauth_token" || !auth.extra.auth.clientId || !auth.extra.auth.subject ||
    auth.clientId !== auth.extra.auth.clientId || metadataBinding !== metadataUrl ||
    auth.resource !== undefined && auth.resource.toString() !== resource) throw new AppError("AUTHENTICATION_REQUIRED", "A verified OAuth resource token is required.", 401);
  if (!auth.token || auth.extra.auth.userId !== auth.extra.userId || auth.extra.auth.subject !== auth.extra.userId) throw new AppError("AUTHENTICATION_REQUIRED", "A verified user OAuth credential is required.", 401);
  let issuer: string;
  try { const key = parsePublishableKey(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, { fatal: true }); issuer = `https://${key!.frontendApi}`; } catch { throw new ConfigurationError(); }
  return resolve({ issuer, subject: auth.extra.userId, clientId: auth.clientId, resource, credentialDigest: digest(auth.token) });
}
async function resolveConnection(credential: VerifiedMcpCredential) {
  const { platform } = await import("../auth");
  return resolveMcpConnection(await platform(), credential);
}
export async function mcpConnectionProbe(auth: Parameters<typeof isClerkAuthInfo>[0]) {
  try {
    await requireMcpActor(auth);
    return { connected: true, businessToolsEnabled: true, authorizationMode: "EXPLICIT_CREDENTIAL_APPROVAL" };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { connected: isClerkAuthInfo(auth), businessToolsEnabled: false, reason: error.code, nextStep: error.message, settingsUrl: `${getApplicationOrigin()}/settings/integrations#claude-integration` };
  }
}
