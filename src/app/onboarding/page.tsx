import { redirect } from "next/navigation";
import { identity, manufacturer } from "@/infrastructure/auth";
import { AppError } from "@/modules/platform/errors";
import { ConfigurationError } from "@/infrastructure/config";
import { ProfileForm } from "@/components/business-forms";
import { IdentityProvider } from "@/components/identity-provider";
import { Brand } from "@/components/workspace-frame";
export const dynamic = "force-dynamic";
export default async function Onboarding() {
  try { await identity(); if (await manufacturer(true)) redirect("/dashboard"); }
  catch (error) {
    if (error instanceof AppError && error.status === 401) redirect("/sign-in");
    if (error instanceof ConfigurationError) return <main id="main" className="auth-page"><section className="panel"><h1>Finish database setup</h1><p>Add the restricted Atlas runtime connection to .env.local and restart the server. The administrative connection is reserved for schema setup.</p></section></main>;
    throw error;
  }
  return <IdentityProvider><main id="main" className="onboarding"><Brand /><span className="eyebrow">YOUR MANUFACTURER WORKSPACE · STEP 1</span><h1>Set up your organization</h1><p>Start with your business details. You can add workshops and create your first challan next.</p><section className="panel"><ProfileForm onboarding /></section></main></IdentityProvider>;
}
