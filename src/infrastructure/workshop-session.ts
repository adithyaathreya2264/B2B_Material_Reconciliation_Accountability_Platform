import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Actor, Grant } from "@/modules/platform/model";
import { WORKSHOP_SESSION_SECONDS } from "@/modules/platform/policy";
import { AppError } from "@/modules/platform/errors";
import { ConfigurationError } from "./config";
const payloadSchema = z.object({ grantId: z.uuid(), orgId: z.uuid(), challanId: z.uuid(), workshopId: z.uuid(), exp: z.number().int().positive().safe() }).strict();
function sessionSecret(value: string | undefined) {
  if (!value || value.length < 43) throw new ConfigurationError();
  return value;
}
export const cookieName = (grantId: string) => `workshop_${z.uuid().parse(grantId)}`;
export function signPortalSession(grant: Grant, secret = process.env.WORKSHOP_SESSION_SECRET, at = Date.now()) {
  const exp = Math.min(at + WORKSHOP_SESSION_SECONDS * 1000, grant.expiresAt.getTime());
  if (grant.revokedAt || exp <= at) throw new AppError("ACCESS_EXPIRED", "This workshop grant is unavailable.", 401);
  const data = payloadSchema.parse({ grantId: grant._id, orgId: grant.orgId, challanId: grant.challanId, workshopId: grant.workshopId, exp });
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return { value: payload + "." + createHmac("sha256", sessionSecret(secret)).update(payload).digest("base64url"), maxAge: Math.floor((exp - at) / 1000) };
}
export function verifyPortalSession(value: string | undefined, grantId: string, secret = process.env.WORKSHOP_SESSION_SECRET, at = Date.now()): Extract<Actor, { kind: "WORKSHOP" }> {
  const key = sessionSecret(secret);
  try {
    const parts = value?.split(".") ?? [];
    if (parts.length !== 2 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) throw new Error();
    const [payload, signature] = parts;
    const expected = createHmac("sha256", key).update(payload).digest();
    const supplied = Buffer.from(signature, "base64url");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new Error();
    const data = payloadSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (data.grantId !== grantId || data.exp <= at) throw new Error();
    return { kind: "WORKSHOP", grantId: data.grantId, orgId: data.orgId, challanId: data.challanId, workshopId: data.workshopId };
  } catch { throw new AppError("ACCESS_EXPIRED", "This workshop session is unavailable or expired.", 401); }
}
