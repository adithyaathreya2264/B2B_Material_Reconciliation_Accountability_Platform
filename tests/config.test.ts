import { describe, expect, it } from "vitest";
import { ConfigurationError, getMcpResourceUrl } from "../src/infrastructure/config";

describe("MCP canonical resource boundary", () => {
  it("accepts the exact hosted resource and local development resource", () => {
    for (const origin of ["https://app.example.test", "http://localhost:3000"]) {
      expect(getMcpResourceUrl({ NEXT_PUBLIC_APP_URL: origin, MCP_RESOURCE_URL: `${origin}/mcp` })).toBe(`${origin}/mcp`);
    }
  });
  it.each([
    {},
    { NEXT_PUBLIC_APP_URL: "https://app.example.test" },
    { NEXT_PUBLIC_APP_URL: "http://app.example.test", MCP_RESOURCE_URL: "http://app.example.test/mcp" },
    { NEXT_PUBLIC_APP_URL: "https://app.example.test/", MCP_RESOURCE_URL: "https://app.example.test/mcp" },
    { NEXT_PUBLIC_APP_URL: "https://app.example.test", MCP_RESOURCE_URL: "https://other.example.test/mcp" },
    { NEXT_PUBLIC_APP_URL: "https://app.example.test", MCP_RESOURCE_URL: "https://app.example.test/mcp?secret=x" },
    { NEXT_PUBLIC_APP_URL: "https://user:password@app.example.test", MCP_RESOURCE_URL: "https://user:password@app.example.test/mcp" },
  ])("rejects missing, insecure or mismatched configuration", (env) => {
    expect(() => getMcpResourceUrl(env)).toThrow(ConfigurationError);
  });
});
