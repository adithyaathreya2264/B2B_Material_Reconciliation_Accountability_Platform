import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const ports = vi.hoisted(() => ({ platform: vi.fn(), consumeLimit: vi.fn(), clerkClient: vi.fn(), transport: vi.fn() }));
vi.mock("../src/infrastructure/auth", () => ({ platform: ports.platform }));
vi.mock("../src/infrastructure/db/repositories/platform", () => ({ consumeLimit: ports.consumeLimit }));
vi.mock("@clerk/nextjs/server", () => ({ clerkClient: ports.clerkClient }));
// Transport is the only protocol seam; the actual Clerk bearer middleware runs.
vi.mock("mcp-handler", () => ({ createMcpHandler: () => ports.transport }));
import { GET, POST, DELETE } from "../src/app/mcp/route";
import { isClerkAuthInfo } from "@clerk/mcp-tools/next";
const origin = "https://route-fixture.example.test", resource = `${origin}/mcp`;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", origin); vi.stubEnv("MCP_RESOURCE_URL", resource);
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "fixture-public-key"); vi.stubEnv("CLERK_SECRET_KEY", "fixture-secret-key");
  // A cold/unreachable database must not delay the anonymous authentication response.
  ports.platform.mockImplementation(() => new Promise(() => {}));
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
describe("MCP route authenticates before database work", () => {
  it.each(["GET", "POST", "DELETE"])("returns the canonical anonymous %s challenge even when Atlas cannot answer", async method => {
    const request = new Request(resource, { method });
    const run = method === "GET" ? GET : method === "POST" ? POST : DELETE;
    const response = await Promise.race([run(request), new Promise<never>((_, reject) => { const timer = setTimeout(() => reject(new Error("Authentication waited on external work.")), 1000); timer.unref(); })]);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="profile"`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toBeTruthy();
    expect(ports.platform).not.toHaveBeenCalled(); expect(ports.consumeLimit).not.toHaveBeenCalled();
    expect(ports.clerkClient).not.toHaveBeenCalled(); expect(ports.transport).not.toHaveBeenCalled();
  });
  it("retains private verified SDK auth when rebuilding a bounded POST, and enforces both counters", async () => {
    const authenticateRequest = vi.fn(async () => ({ isAuthenticated: true, toAuth: () => ({ isAuthenticated: true, tokenType: "oauth_token", clientId: "fixture-client", userId: "fixture-user", subject: "fixture-user", id: "fixture-token-id", scopes: ["profile"], getToken: async () => "synthetic-token" }) }));
    ports.clerkClient.mockResolvedValue({ authenticateRequest });
    ports.platform.mockResolvedValue({ db: {} }); ports.consumeLimit.mockResolvedValue(true);
    ports.transport.mockImplementation(async (request: Request) => {
      expect(isClerkAuthInfo(Reflect.get(request, "auth"))).toBe(true);
      expect(await request.text()).toBe('{"jsonrpc":"2.0"}');
      return Response.json({ ok: true });
    });
    const response = await POST(new Request(resource, { method: "POST", headers: { authorization: "Bearer synthetic-token", "content-type": "application/json" }, body: '{"jsonrpc":"2.0"}' }));
    expect(response.status).toBe(200);
    expect(authenticateRequest).toHaveBeenCalledOnce(); expect(ports.platform).toHaveBeenCalledOnce();
    expect(ports.consumeLimit).toHaveBeenCalledTimes(2); expect(ports.transport).toHaveBeenCalledOnce();
  });
  it("still rejects oversized authenticated bodies before database or protocol work", async () => {
    ports.clerkClient.mockResolvedValue({ authenticateRequest: async () => ({ isAuthenticated: true, toAuth: () => ({ isAuthenticated: true, tokenType: "oauth_token", clientId: "fixture-client", userId: "fixture-user", subject: "fixture-user", id: "fixture-token-id", scopes: ["profile"], getToken: async () => "synthetic-token" }) }) });
    const response = await POST(new Request(resource, { method: "POST", headers: { authorization: "Bearer synthetic-token" }, body: "x".repeat(262145) }));
    expect(response.status).toBe(413); expect(ports.platform).not.toHaveBeenCalled(); expect(ports.transport).not.toHaveBeenCalled();
  });
  it("still rate-limits authenticated requests before dispatching protocol work", async () => {
    ports.clerkClient.mockResolvedValue({ authenticateRequest: async () => ({ isAuthenticated: true, toAuth: () => ({ isAuthenticated: true, tokenType: "oauth_token", clientId: "fixture-client", userId: "fixture-user", subject: "fixture-user", id: "fixture-token-id", scopes: ["profile"], getToken: async () => "synthetic-token" }) }) });
    ports.platform.mockResolvedValue({ db: {} }); ports.consumeLimit.mockResolvedValue(false);
    const response = await GET(new Request(resource, { headers: { authorization: "Bearer synthetic-token" } }));
    expect(response.status).toBe(429); expect(ports.platform).toHaveBeenCalledOnce();
    expect(ports.transport).not.toHaveBeenCalled();
  });
});
