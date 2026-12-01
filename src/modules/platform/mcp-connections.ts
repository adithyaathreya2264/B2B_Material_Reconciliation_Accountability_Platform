import { randomUUID } from "node:crypto";
import { identityState, repository } from "@/infrastructure/db/repositories/platform";
import type { Platform } from "./service";
import { digest } from "./service";
import type { Actor, McpGrant } from "./model";
import { AppError, requireState as guard } from "./errors";

export type VerifiedMcpCredential = Readonly<{ issuer: string; subject: string; clientId: string; resource: string; credentialDigest: string }>;
const pending = (g: McpGrant) => g.credentialBindingVersion === 1 && g.authorizationState === "PENDING" && !g.revokedAt;
export function mcpConnectionView(g: McpGrant) {
  return { connectionId: g._id, clientId: g.clientId, status: g.expiresAt <= new Date() ? "EXPIRED" : pending(g) ? "PENDING_APPROVAL" : g.status === "ACTIVE" ? "APPROVED" : "REVOKED", expiresAt: g.expiresAt, requestedAt: g.createdAt, capabilities: g.capabilities };
}
/** Called only with identity and credential digest produced from verified SDK context. */
export async function resolveMcpConnection(service: Platform, credential: VerifiedMcpCredential): Promise<Extract<Actor, { kind: "MCP" }>> {
  const session = service.client.startSession();
  let result: { actor?: Extract<Actor, { kind: "MCP" }>; state: string };
  try {
    result = await session.withTransaction(async () => {
      const identity = await identityState(service.db, credential.issuer, credential.subject, session);
      const membership = identity.membership;
      guard(membership, "ONBOARDING_REQUIRED", "Sign in to the application with the same Clerk account and finish organization setup.", 403);
      const repo = repository(service.db, membership, session);
      guard(await repo.lockMembership(membership._id, membership.userId), "ACCESS_DENIED", "Workspace membership is inactive.", 403);
      const grantKey = digest(JSON.stringify([credential.issuer, credential.subject, credential.clientId, credential.resource, credential.credentialDigest]));
      let grant = await repo.one("mcp_grants", { userId: membership.userId, grantKey });
      if (!grant) {
        const grants = await repo.find("mcp_grants", { userId: membership.userId });
        guard(grants.filter(g => pending(g) && g.expiresAt > new Date()).length < 20, "RATE_LIMITED", "Review or disconnect pending Claude connections in Settings before requesting another.", 429);
        const now = new Date();
        grant = { _id: randomUUID(), orgId: membership.orgId, userId: membership.userId, membershipId: membership._id, grantKey, status: "REVOKED", ...credential, authorizationGeneration: randomUUID(), capabilities: ["mcp:read", "mcp:draft"], expiresAt: new Date(now.getTime() + 30 * 86400000), lock: 0, createdAt: now, updatedAt: now, authorizationState: "PENDING", credentialBindingVersion: 1 };
        // Persist only the digest, never an access/refresh token or credential object.
        await repo.insert("mcp_grants", grant);
        await repo.insert("audit_events", { _id: randomUUID(), actorKind: "MCP", actorId: grant._id, action: "MCP_CONNECTION_REQUESTED", targetType: "mcp_connection", targetId: grant._id, metadata: {}, recordedAt: now });
      }
      if (grant.expiresAt <= new Date()) return { state: "EXPIRED" };
      if (pending(grant)) return { state: "PENDING" };
      if (grant.status !== "ACTIVE" || grant.authorizationState !== "APPROVED" || grant.credentialBindingVersion !== 1 || grant.revokedAt) return { state: "REVOKED" };
      return { state: "APPROVED", actor: { kind: "MCP", orgId: membership.orgId, userId: membership.userId, membershipId: membership._id, grantId: grant._id, issuer: credential.issuer, subject: credential.subject, clientId: credential.clientId, resource: credential.resource, authorizationGeneration: grant.authorizationGeneration } };
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  } finally { await session.endSession(); }
  if (result.actor) return result.actor;
  if (result.state === "PENDING") throw new AppError("MCP_APPROVAL_REQUIRED", "Open the application's Settings → Claude integration, approve the pending connection from this attempt, then retry. A refreshed credential needs its own approval.", 403);
  throw new AppError("MCP_CONNECTION_REVOKED", "This credential is revoked or expired. Reconnect in Claude to obtain a new credential, then explicitly approve its new request in the application's Claude integration settings. The same OAuth client may be reused.", 403);
}
export async function approveMcpConnection(service: Platform, actor: Actor, operation: string, connectionId: string) {
  service.assertManufacturer(actor);
  return service.execute(actor, `mcp:approve:${connectionId}`, operation, { connectionId }, async repo => {
    const grant = await repo.one("mcp_grants", { _id: connectionId, userId: actor.userId });
    guard(grant && pending(grant) && grant.expiresAt > new Date() && grant.membershipId === actor.membershipId, "ACCESS_DENIED", "Only your unexpired pending connection can be approved. Revoked credentials cannot be reactivated.", 403);
    await repo.set("mcp_grants", grant._id, { status: "ACTIVE", authorizationState: "APPROVED", updatedAt: new Date() });
    await service.audit(repo, actor, "MCP_CONNECTION_APPROVED", grant._id, undefined, { capabilities: grant.capabilities });
    return { connectionId: grant._id, status: "APPROVED", businessToolsEnabled: true };
  });
}
