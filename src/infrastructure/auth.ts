import "server-only";
import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { database } from "./db/client";
import { identityLookup } from "./db/repositories/platform";
import { AppError, requireState as guard } from "@/modules/platform/errors";
import { MaterialPlatform } from "@/modules/platform/operations";
import type { Actor } from "@/modules/platform/model";
import { id } from "@/modules/platform/validation";
import { cookieName, verifyPortalSession } from "./workshop-session";
import { ConfigurationError } from "./config";
export { cookieName, signPortalSession } from "./workshop-session";

export async function platform() {
  const { client, db } = await database();
  return new MaterialPlatform(db, client);
}
export async function identity() {
  const session = await auth({ acceptsToken: "session_token" });
  guard(session.userId && typeof session.sessionClaims?.iss === "string", "AUTHENTICATION_REQUIRED", "Please sign in.", 401);
  return { subject: session.userId, issuer: session.sessionClaims.iss };
}
export async function manufacturer(optional = false): Promise<Extract<Actor, { kind: "MANUFACTURER" }> | null> {
  const who = await identity();
  const service = await platform();
  const session = service.client.startSession();
  try {
    const membership = await identityLookup(service.db, who.issuer, who.subject, session);
    if (!membership && optional) return null;
    guard(membership, "ONBOARDING_REQUIRED", "Set up your organization first.", 403);
    return { kind: "MANUFACTURER", userId: membership.userId, orgId: membership.orgId, membershipId: membership._id };
  } finally { await session.endSession(); }
}
export async function workshopActor(grantId: string): Promise<Extract<Actor, { kind: "WORKSHOP" }>> {
  id.parse(grantId);
  try {
    const actor = verifyPortalSession((await cookies()).get(cookieName(grantId))?.value, grantId);
    await (await platform()).read(actor, async () => null);
    return actor;
  } catch (error) {
    if (error instanceof ConfigurationError || error instanceof AppError && error.status === 503) throw error;
    throw new AppError("ACCESS_EXPIRED", "This workshop access is unavailable. Ask the manufacturer for a new link.", 401);
  }
}
