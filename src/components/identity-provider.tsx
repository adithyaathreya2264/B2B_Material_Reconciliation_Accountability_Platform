import { ClerkProvider } from "@clerk/nextjs";
import { headers } from "next/headers";
import { getApplicationOrigin } from "@/infrastructure/config";
export async function IdentityProvider({ children }: { children: React.ReactNode }) {
  const policy = (await headers()).get("Content-Security-Policy");
  const nonce = policy?.match(/'nonce-([^']+)'/)?.[1];
  const origin = getApplicationOrigin();
  return <ClerkProvider nonce={nonce} allowedRedirectOrigins={[origin]} allowedRedirectProtocols={[new URL(origin).protocol]} signInUrl="/sign-in" signUpUrl="/sign-up" signInFallbackRedirectUrl="/dashboard" signUpFallbackRedirectUrl="/onboarding">{children}</ClerkProvider>;
}
