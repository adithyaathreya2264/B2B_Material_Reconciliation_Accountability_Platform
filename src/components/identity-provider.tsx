import { ClerkProvider } from "@clerk/nextjs";
import { headers } from "next/headers";
import { getApplicationOrigin } from "@/infrastructure/config";
export async function IdentityProvider({ children }: { children: React.ReactNode }) {
  const policy = (await headers()).get("Content-Security-Policy");
  const nonce = policy?.match(/'nonce-([^']+)'/)?.[1];
  const origin = getApplicationOrigin();
  return <ClerkProvider nonce={nonce} appearance={{ variables: { colorPrimary: "#27351A", colorBackground: "#FFFFFF", colorForeground: "#171A14", colorMutedForeground: "#60665C", colorInput: "#FFFFFF", colorInputForeground: "#171A14", borderRadius: "0.5rem", fontFamily: "var(--font-figtree), system-ui, sans-serif" }, elements: { cardBox: "identity-card", formButtonPrimary: "identity-primary" } }} allowedRedirectOrigins={[origin]} allowedRedirectProtocols={[new URL(origin).protocol]} signInUrl="/sign-in" signUpUrl="/sign-up" signInFallbackRedirectUrl="/dashboard" signUpFallbackRedirectUrl="/onboarding">{children}</ClerkProvider>;
}
