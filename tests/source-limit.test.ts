import { createHmac } from "node:crypto";
import { expect, it } from "vitest";
import { sourceLimitKey } from "../src/infrastructure/http/source-limit";
const secret = "synthetic-proxy-test-secret-never-production", timestamp = "1796083200000";
const req = (headers: Record<string, string>) => new Request("http://localhost:3000", { headers });
function signed(ip: string) { return { "x-mrap-source-ip": ip, "x-mrap-source-timestamp": timestamp, "x-mrap-source-signature": createHmac("sha256", secret).update(`${timestamp}:${ip}`).digest("hex") }; }
it("does not trust arbitrary forwarded addresses or unsigned source headers", () => {
  expect(sourceLimitKey(req({ "x-forwarded-for": "198.51.100.1" }), "")).toBe("unattributed-local-source");
  expect(() => sourceLimitKey(req({ "x-forwarded-for": "198.51.100.1" }), secret, Number(timestamp))).toThrow("verification failed");
});
it("separates authenticated source buckets without persisting raw IPs", () => {
  const a = sourceLimitKey(req(signed("198.51.100.1")), secret, Number(timestamp));
  const b = sourceLimitKey(req(signed("198.51.100.2")), secret, Number(timestamp));
  expect(a).not.toBe(b); expect(a).toMatch(/^[a-f0-9]{64}$/);
  expect(() => sourceLimitKey(req(signed("198.51.100.1")), secret, Number(timestamp) + 31000)).toThrow();
  expect(() => sourceLimitKey(req({ ...signed("198.51.100.1"), "x-mrap-source-ip": "198.51.100.2" }), secret, Number(timestamp))).toThrow();
});
