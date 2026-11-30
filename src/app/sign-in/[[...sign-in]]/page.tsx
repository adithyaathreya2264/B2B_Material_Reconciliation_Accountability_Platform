import { SignIn } from "@clerk/nextjs";
import { IdentityProvider } from "@/components/identity-provider";
export default function SignInPage() { return <IdentityProvider><main id="main" className="auth-page"><h1>Material Accountability</h1><p>Sign in to your manufacturer workspace.</p><SignIn /></main></IdentityProvider>; }
