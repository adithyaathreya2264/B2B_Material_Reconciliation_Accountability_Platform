import type { McpAuthOptions } from "@clerk/mcp-tools/next";
import { getMcpResourceUrl, identityConfigured, ConfigurationError } from "../config";

export function mcpOptions(): McpAuthOptions {
  if (!identityConfigured()) throw new ConfigurationError();
  return { resourceUrl: getMcpResourceUrl(), requiredScopes: ["profile"], discoverable: false };
}
