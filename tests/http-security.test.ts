import { afterEach, expect, it, vi } from "vitest";
import { body, boundedBody } from "../src/infrastructure/http/api";
afterEach(() => vi.unstubAllEnvs());
it("enforces origin and the JSON media type before accepting writes", async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
  const request = (origin: string, type: string) => new Request("http://localhost:3000/api/v1/challans", { method: "POST", headers: { origin, "content-type": type }, body: "{}" });
  await expect(body(request("https://untrusted.example", "application/json"))).rejects.toMatchObject({ status: 403 });
  await expect(body(request("http://localhost:3000", "application/jsonp"))).rejects.toMatchObject({ status: 400 });
  await expect(body(request("http://localhost:3000", "application/json; charset=utf-8"))).resolves.toEqual({});
});
it("bounds streamed bodies by UTF-8 bytes, including multibyte text", async () => {
  await expect(boundedBody(new Request("http://localhost:3000/mcp", { method: "POST", body: "a".repeat(262145) }))).rejects.toMatchObject({ status: 413 });
  await expect(boundedBody(new Request("http://localhost:3000/mcp", { method: "POST", body: "😀".repeat(65537) }))).rejects.toMatchObject({ status: 413 });
  await expect(boundedBody(new Request("http://localhost:3000/mcp", { method: "POST", body: "a".repeat(262144) }))).resolves.toHaveLength(262144);
});
