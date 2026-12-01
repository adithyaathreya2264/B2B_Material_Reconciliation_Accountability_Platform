import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { AppError } from "@/modules/platform/errors";
import { ConfigurationError } from "../config";
// The local Next handler has no authenticated socket-peer address. Forwarded
// headers are deliberately ignored. A controlled proxy may sign its source IP.
export function sourceLimitKey(request: Request, secret = process.env.TRUSTED_PROXY_IP_SECRET, now = Date.now()) {
  if (!secret) return "unattributed-local-source";
  if (secret.length < 32) throw new ConfigurationError();
  const ip = request.headers.get("x-mrap-source-ip") ?? "";
  const timestamp = request.headers.get("x-mrap-source-timestamp") ?? "";
  const signature = request.headers.get("x-mrap-source-signature") ?? "";
  const expected = createHmac("sha256", secret).update(`${timestamp}:${ip}`).digest("hex");
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (!isIP(ip) || !/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 30000 || a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new AppError("ACCESS_DENIED", "Trusted request source verification failed.", 403);
  }
  return createHmac("sha256", secret).update(`rate-limit:${ip}`).digest("hex");
}
