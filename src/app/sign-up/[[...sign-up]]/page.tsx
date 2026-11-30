import { SignUp } from "@clerk/nextjs";
import { IdentityProvider } from "@/components/identity-provider";
export default function SignUpPage() { return <IdentityProvider><main id="main" className="auth-page"><h1>Create your manufacturer account</h1><SignUp /></main></IdentityProvider>; }
