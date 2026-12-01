import { SignUp } from "@clerk/nextjs";
import { IdentityProvider } from "@/components/identity-provider";
import { AuthComposition } from "@/components/auth-composition";
export default function SignUpPage() { return <IdentityProvider><AuthComposition><h1>Create your manufacturer account</h1><p>A clearer view of your material, from dispatch to return.</p><SignUp /></AuthComposition></IdentityProvider>; }
