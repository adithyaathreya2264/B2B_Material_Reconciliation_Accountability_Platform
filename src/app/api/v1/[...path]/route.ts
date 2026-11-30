import { cookies } from "next/headers";
import { identity, manufacturer, platform, workshopActor } from "@/infrastructure/auth";
import { cookieName } from "@/infrastructure/workshop-session";
import { createMaterialApi } from "@/infrastructure/http/material-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handler = createMaterialApi({ identity, manufacturer, platform, workshopActor,
  async setPortalCookie(grantId, session, secure) {
    (await cookies()).set(cookieName(grantId), session.value, { httpOnly: true, secure, sameSite: "strict", path: "/", maxAge: session.maxAge });
  },
});
export { handler as GET, handler as POST, handler as PATCH };
