import { UserButton } from "@clerk/nextjs";
import { IdentityProvider } from "./identity-provider";
import { WorkspaceFrame } from "./workspace-frame";
export function WorkspaceShell({ children, organization }: { children: React.ReactNode; organization: string; active: string }) {
  return <IdentityProvider><WorkspaceFrame organization={organization} account={<UserButton />}>{children}</WorkspaceFrame></IdentityProvider>;
}
export function PageHead({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) { return <div className="page-head"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{action}</div>; }
export { Badge } from "./badge";
export { rupees } from "./display";
