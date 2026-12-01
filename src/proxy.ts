import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextRequest, type NextFetchEvent } from "next/server";
const authenticated = clerkMiddleware({ authorizedParties: process.env.NEXT_PUBLIC_APP_URL ? [process.env.NEXT_PUBLIC_APP_URL] : [], contentSecurityPolicy: { strict: true, directives: { "frame-ancestors": ["none"], "object-src": ["none"], "base-uri": ["self"], "script-src-attr": ["none"], "img-src": ["data:", "blob:"] } } });
export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (!/^\/w(?:\/|$)/.test(request.nextUrl.pathname)) return authenticated(request, event);
  // Workshop pages never initialize the manufacturer identity provider.
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; script-src-attr 'none'`;
  const headers = new Headers(request.headers); headers.set("Content-Security-Policy", policy);
  const result = NextResponse.next({ request: { headers } }); result.headers.set("Content-Security-Policy", policy);
  return result;
}
export const config = { matcher: ["/((?!_next|.*\\.(?:html?|css|js(?!on)|jpe?g|png|gif|svg|ico|woff2?|ttf|map)).*)"] };
