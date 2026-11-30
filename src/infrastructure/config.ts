export class ConfigurationError extends Error {
  constructor() { super("Required service configuration is unavailable."); }
}

type Environment = Readonly<Record<string, string | undefined>>;

export function getApplicationOrigin(env: Environment = process.env): string {
  const origin = env.NEXT_PUBLIC_APP_URL;
  if (!origin) throw new ConfigurationError();
  let url: URL;
  try { url = new URL(origin); } catch { throw new ConfigurationError(); }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.username || url.password || url.search || url.hash ||
      url.pathname !== "/" || origin !== url.origin ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) throw new ConfigurationError();
  return origin;
}
export function getMcpResourceUrl(env: Environment = process.env): string {
  const origin = getApplicationOrigin(env);
  const resource = env.MCP_RESOURCE_URL;
  if (resource !== `${origin}/mcp`) throw new ConfigurationError();
  return resource;
}

export function identityConfigured(env: Environment = process.env): boolean {
  return Boolean(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && env.CLERK_SECRET_KEY);
}
