import { SignIn } from "@clerk/nextjs";
import { IdentityProvider } from "@/components/identity-provider";
import { AuthComposition } from "@/components/auth-composition";
export default function SignInPage() { return <IdentityProvider><AuthComposition><h1>Welcome back.</h1><p>Sign in to your manufacturer workspace.</p><SignIn /></AuthComposition></IdentityProvider>; }
