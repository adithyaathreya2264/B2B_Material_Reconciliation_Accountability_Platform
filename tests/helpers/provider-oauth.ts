import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import type { createClerkClient } from "@clerk/backend";
import { auth, Client, StreamableHTTPClientTransport, type OAuthClientProvider } from "@modelcontextprotocol/client";

// This is a registered, disposable protocol-test client and loopback callback.
// It is not Claude, a production connector callback or a consent bypass.
export async function verifyProviderOAuth(page: Page, clerk: ReturnType<typeof createClerkClient>, run: string, email: string, password: string, fixtureUserId: string) {
  const origin = "http://localhost:3000", resource = `${origin}/mcp`, name = `mrap-oauth-fixture-${run}`;
  let applicationId: string | undefined, callback: URLSearchParams | undefined, state = "", verifier = "", stage = "callback-listener", negativeResource = "", issuer = "";
  let tokens: Awaited<ReturnType<OAuthClientProvider["tokens"]>>;
  const listener = createServer((request, response) => {
    const url = new URL(request.url!, "http://localhost");
    response.setHeader("Cache-Control", "no-store"); response.setHeader("Referrer-Policy", "no-referrer");
    if (url.pathname === "/callback") { callback = url.searchParams; response.end("Protocol test callback received. You may return to the application."); }
    else if (url.pathname === "/negative-metadata") { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({ resource: negativeResource, authorization_servers: [issuer], scopes_supported: ["profile"] })); }
    else { response.statusCode = 404; response.end(); }
  });
  await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve));
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Protocol fixture listener unavailable.");
  const callbackOrigin = `http://localhost:${address.port}`, redirect = `${callbackOrigin}/callback`;
  negativeResource = `${callbackOrigin}/negative-resource`;
  let client: Client | undefined;
  const requests: { kind: string; status: number }[] = [];
  let codeAttempts = 0;
  try {
    stage = "provider-client-creation";
    const application = await clerk.oauthApplications.create({ name, redirectUris: [redirect], scopes: "openid profile email offline_access", public: true });
    applicationId = application.id;
    const ownedUser = await clerk.users.getUser(fixtureUserId);
    if (ownedUser.privateMetadata.fixtureRun !== run || !ownedUser.emailAddresses.some(address => address.emailAddress === email)) throw new Error("OAuth fixture identity ownership mismatch.");
    stage = "resource-discovery";
    const metadata = await (await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`)).json();
    issuer = metadata.authorization_servers[0];
    const expectedIssuer = `https://${Buffer.from(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY!.split("_").slice(2).join("_"), "base64").toString().replace(/\$$/, "")}`;
    if (issuer !== expectedIssuer) throw new Error("Unexpected authorization issuer.");
    let pkceSeen = false;
    const provider: OAuthClientProvider = {
      redirectUrl: redirect,
      clientMetadata: { client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: "openid profile email offline_access" },
      clientInformation: () => ({ client_id: application.clientId }),
      tokens: () => tokens, saveTokens(value) { tokens = value; },
      state() { state = randomUUID(); return state; }, saveCodeVerifier(value) { verifier = value; }, codeVerifier: () => verifier,
      async redirectToAuthorization(url) {
        stage = "authorization-navigation";
        pkceSeen ||= url.searchParams.get("code_challenge_method") === "S256";
        callback = undefined;
        await page.goto(url.toString());
        stage = "provider-consent";
        const until = Date.now() + 45000;
        let lastCodeAttempt = 0;
        while (!callback && Date.now() < until) {
          const allowedOrigins = [origin, callbackOrigin, new URL(issuer).origin, new URL(issuer.replace(".clerk.accounts.dev", ".accounts.dev")).origin];
          if (!allowedOrigins.includes(new URL(page.url()).origin)) throw new Error("Unexpected provider sign-in origin.");
          const identifier = page.locator('input[name="identifier"], input[name="emailAddress"], input[autocomplete="username"], input[autocomplete="email"]').first();
          const passwordInput = page.getByLabel(/^password$/i).first();
          const code = page.locator('input[name="code"], input[autocomplete="one-time-code"]').first();
          if (await identifier.isVisible()) { stage = "provider-email-entry"; await identifier.fill(email, { timeout: 1000 }).catch(() => undefined); }
          if (await passwordInput.isVisible()) { stage = "provider-password-entry"; await passwordInput.fill(password, { timeout: 1000 }).catch(() => undefined); }
          if (await code.isVisible() && Date.now() - lastCodeAttempt > 5000) { lastCodeAttempt = Date.now(); codeAttempts++; await code.fill(""); await code.pressSequentially("424242"); }
          const approve = page.getByRole("button", { name: /^(allow|authorize|accept|continue|approve)( access)?$/i }).first();
          if (await approve.isVisible() && await approve.isEnabled()) { stage = "provider-button-click"; await approve.click({ noWaitAfter: true, timeout: 1000 }).catch(() => undefined); }
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        if (!callback) throw new Error("Protocol fixture consent did not finish.");
      },
    };
    async function grant(serverUrl: string, scope: string, resourceMetadataUrl?: URL): Promise<NonNullable<Awaited<ReturnType<OAuthClientProvider["tokens"]>>>> {
      tokens = undefined; callback = undefined;
      stage = "authorization-discovery";
      const options = { serverUrl, scope, resourceMetadataUrl, fetchFn: async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
        const response = await fetch(input, init);
        requests.push({ kind: url.pathname.includes("token") ? "TOKEN" : url.pathname.includes("well-known") ? "METADATA" : "OTHER", status: response.status });
        return response;
      } };
      if (await auth(provider, options) !== "REDIRECT") throw new Error("Expected fresh provider consent.");
      const params = callback as URLSearchParams | undefined;
      stage = "authorization-callback-validation";
      if (!params || params.get("state") !== state || !params.get("code") || params.has("error")) throw new Error("Protocol callback validation failed.");
      stage = "code-exchange";
      if (await auth(provider, { ...options, authorizationCode: params.get("code")!, iss: params.get("iss") ?? undefined }) !== "AUTHORIZED") throw new Error("Token exchange failed.");
      const issued = await provider.tokens();
      if (!issued) throw new Error("Token exchange did not issue credentials.");
      return issued;
    }
    stage = "consent-and-pkce-exchange";
    const valid = await grant(resource, "openid profile email offline_access");
    if (!pkceSeen) throw new Error("PKCE was not used.");
    stage = "verified-provider-token-fields";
    const introspection = await fetch("https://api.clerk.com/oauth_applications/access_tokens/verify", { method: "POST", headers: { Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ access_token: valid.access_token }) });
    if (!introspection.ok) throw new Error("Provider verification failed.");
    const verified = await introspection.json();
    const generationFields = ["grant_id", "authorization_id", "consent_id"].filter(key => typeof verified[key] === "string");
    stage = "official-client-protocol-discovery";
    client = new Client({ name: "isolated-protocol-fixture", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { Authorization: `Bearer ${valid.access_token}` } } }));
    const tools = await client.listTools();
    const required = ["list_workshops", "create_challan_draft", "get_challan_details", "list_outstanding_materials", "list_discrepancies", "list_upcoming_deadlines"];
    if (!required.every(name => tools.tools.some(tool => tool.name === name))) throw new Error("Business tool inventory incomplete.");
    const denied = await client.callTool({ name: "list_workshops", arguments: {} });
    if (!denied.isError || !JSON.stringify(denied.content).includes("MCP_AUTHORIZATION_GENERATION_UNVERIFIED")) throw new Error("Unverified business connection was not safely denied.");
    await client.close(); client = undefined;
    const protectedRequest = (token: string) => fetch(resource, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    const idToken = (valid as unknown as { id_token?: string }).id_token;
    stage = "id-token-type-denial";
    const idTokenDenied = idToken ? (await protectedRequest(idToken)).status === 401 : null;
    if (idTokenDenied === false) throw new Error("ID token accepted by resource.");
    stage = "missing-scope-denial";
    const insufficient = await grant(resource, "openid");
    const scopeDenied = (await protectedRequest(insufficient.access_token)).status === 403;
    if (!scopeDenied) throw new Error("Insufficient scope accepted.");
    stage = "wrong-resource-denial";
    const wrong = await grant(negativeResource, "profile", new URL(`${callbackOrigin}/negative-metadata`));
    const resourceDenied = (await protectedRequest(wrong.access_token)).status === 401;
    if (!resourceDenied) throw new Error("Wrong-resource access accepted.");
    await writeFile("docs/evidence/provider-oauth.json", JSON.stringify({ fixtureOAuthClient: true, actualClaudeAcceptance: false, pkceS256: pkceSeen, sixToolsDiscovered: true, generationUnverifiedBusinessDenied: true, insufficientScopeDenied: scopeDenied, wrongResourceDenied: resourceDenied, idTokenDenied, refreshTokenAvailable: Boolean(valid.refresh_token), tokenFormat: valid.access_token.split(".").length === 3 ? "JWT" : "OPAQUE", observedGenerationFields: generationFields, generationBindingProven: false }, null, 2));
  } catch (error) {
    // Never include SDK exceptions: token exchange failures may contain tokens,
    // client credentials, authorization codes or full response bodies.
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    const candidateCode = code ?? callback?.get("error");
    const safeCode = ["invalid_scope", "invalid_client", "invalid_request", "unauthorized_client", "invalid_grant", "invalid_target", "access_denied", "unsupported_response_type"].includes(String(candidateCode)) ? candidateCode : null;
    const publicLabels = (await page.getByRole("button").allTextContents().catch(() => [])).map(label => label.trim().replaceAll(name, "[test client]")).filter(label => label.length < 100 && !/[A-Za-z0-9_-]{25,}/.test(label));
    const fields = await page.locator("input").evaluateAll(elements => elements.filter((e): e is HTMLInputElement => e instanceof HTMLInputElement).map(e => ({ type: e.type, name: e.name, autocomplete: e.autocomplete }))).catch(() => []);
    const path = new URL(page.url()).pathname;
    const pageKind = ["consent", "sign-in", "sign-up", "oauth", "error", "callback"].find(kind => path.includes(kind)) ?? "OTHER";
    await writeFile("docs/evidence/provider-oauth-diagnostic.json", JSON.stringify({ stage, oauthErrorCode: safeCode, requests, pageKind, publicOrigin: new URL(page.url()).origin, callback: { received: Boolean(callback), codePresent: Boolean(callback?.get("code")), statePresent: Boolean(callback?.get("state")), stateMatches: callback?.get("state") === state, errorPresent: callback?.has("error") ?? false }, codeAttempts, buttonLabels: publicLabels, inputAttributes: fields, actualClaudeAcceptance: false, credentialsRecorded: false }, null, 2));
    throw new Error(`Synthetic provider OAuth verification failed at stage: ${stage}; code: ${safeCode ?? "not disclosed"}. No token material is included.`);
  } finally {
    await client?.close().catch(() => undefined);
    let cleanupFailed = false;
    try { if (applicationId) {
      const owned = await clerk.oauthApplications.get(applicationId);
      if (owned.name !== name) throw new Error("Protocol-client cleanup ownership verification failed.");
      await clerk.oauthApplications.delete(applicationId);
    } } catch { cleanupFailed = true; }
    await new Promise<void>(resolve => listener.close(() => resolve()));
    await page.goto(`${origin}/dashboard`);
    if (cleanupFailed) throw new Error("Synthetic OAuth client cleanup needs investigation; no credentials are included.");
  }
}
