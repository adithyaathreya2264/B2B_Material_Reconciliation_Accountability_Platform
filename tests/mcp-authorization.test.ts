import { afterEach, describe, expect, it, vi } from "vitest";
import { isClerkAuthInfo, toClerkAuthInfo, withClerkMcpAuth, type ClerkOAuthClient } from "@clerk/mcp-tools/next";
import { AppError } from "../src/modules/platform/errors";
import { requireMcpActor } from "../src/infrastructure/mcp/authorization";
const origin = "https://mcp-fixture.example.test", resource = `${origin}/mcp`;
afterEach(() => vi.unstubAllEnvs());
function configure() {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
  vi.stubEnv("MCP_RESOURCE_URL", resource);
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_" + Buffer.from("fixture.clerk.accounts.dev$").toString("base64"));
}
function verifiedAuth() {
  return { isAuthenticated: true as const, tokenType: "oauth_token" as const, clientId: "fixture-client", userId: "fixture-user", subject: "fixture-user", id: "fixture-token-id", scopes: ["profile"], getToken: async () => "synthetic-token" };
}
describe("Clerk MCP adapter resource binding", () => {
  it("accepts actual SDK middleware metadata without its optional resource field, then requests explicit credential approval", async () => {
    configure();
    let checkedAudience = false, checkedProvenance = false;
    const client: ClerkOAuthClient = { async authenticateRequest(_request, options) {
      checkedAudience = options?.acceptsToken === "oauth_token" && (Array.isArray(options.audience) ? options.audience.includes(resource) : options.audience === resource);
      if (!checkedAudience) throw new Error("Resource verification options were missing.");
      return { isAuthenticated: true, toAuth: verifiedAuth };
    } };
    const handler = withClerkMcpAuth(async request => {
      const auth = (request as Request & { auth?: Parameters<typeof isClerkAuthInfo>[0] }).auth;
      checkedProvenance = isClerkAuthInfo(auth);
      expect(auth?.resource).toBeUndefined();
      expect(auth?.resourceMetadataUrl).toBe(`${origin}/.well-known/oauth-protected-resource/mcp`);
      const resolve = vi.fn(async () => { throw new AppError("MCP_APPROVAL_REQUIRED", "Approve in application settings.", 403); });
      await expect(requireMcpActor(auth, resolve)).rejects.toMatchObject({ code: "MCP_APPROVAL_REQUIRED", status: 403 });
      expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ issuer: "https://fixture.clerk.accounts.dev", subject: "fixture-user", clientId: "fixture-client", resource, credentialDigest: expect.stringMatching(/^[a-f0-9]{64}$/) }));
      return new Response(null, { status: 204 });
    }, { resourceUrl: resource, requiredScopes: ["profile"], discoverable: false, clerkClient: client });
    const response = await handler(new Request(resource, { headers: { Authorization: "Bearer synthetic-token" } }));
    expect(response.status).toBe(204);
    expect(checkedAudience).toBe(true); expect(checkedProvenance).toBe(true);
  });
  it("rejects unverified objects even if their public fields imitate the SDK", async () => {
    configure();
    const sdk = toClerkAuthInfo(verifiedAuth(), "synthetic-token")!;
    const forged = { ...sdk, resource: new URL(resource), resourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource/mcp` };
    await expect(requireMcpActor(forged)).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED", status: 401 });
    await expect(requireMcpActor(undefined)).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  });
  it("keeps missing-token and insufficient-scope rejection in the real SDK middleware", async () => {
    configure();
    const reachedBusiness = vi.fn(async () => new Response(null, { status: 204 }));
    const verifier = vi.fn(async () => ({ isAuthenticated: true as const, toAuth: () => ({ ...verifiedAuth(), scopes: ["openid"] }) }));
    const handler = withClerkMcpAuth(reachedBusiness, { resourceUrl: resource, requiredScopes: ["profile"], discoverable: false, clerkClient: { authenticateRequest: verifier } });
    expect((await handler(new Request(resource))).status).toBe(401);
    expect(verifier).not.toHaveBeenCalled();
    const insufficient = await handler(new Request(resource, { headers: { Authorization: "Bearer synthetic-token" } }));
    expect(insufficient.status).toBe(403);
    expect(insufficient.headers.get("www-authenticate")).toContain("insufficient_scope");
    expect(reachedBusiness).not.toHaveBeenCalled();
  });
  it.each(["missing metadata", "wrong metadata", "wrong resource", "wrong client"])("rejects %s despite SDK provenance", async kind => {
    configure();
    const auth = toClerkAuthInfo(verifiedAuth(), "synthetic-token")!;
    Reflect.set(auth, "resourceMetadataUrl", `${origin}/.well-known/oauth-protected-resource/mcp`);
    if (kind === "missing metadata") Reflect.deleteProperty(auth, "resourceMetadataUrl");
    if (kind === "wrong metadata") Reflect.set(auth, "resourceMetadataUrl", "https://other.example.test/.well-known/oauth-protected-resource/mcp");
    if (kind === "wrong resource") auth.resource = new URL("https://other.example.test/mcp");
    if (kind === "wrong client") auth.clientId = "other-client";
    await expect(requireMcpActor(auth)).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED", status: 401 });
  });
});
