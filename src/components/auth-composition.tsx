import Link from "next/link";
import { Boxes } from "lucide-react";
import { WorkflowIllustration } from "./presentation";
export function AuthComposition({ children }: { children: React.ReactNode }) {
  return <div className="auth-layout"><aside className="auth-story"><Link href="/" className="brand"><span className="brand-mark"><Boxes size={23} aria-hidden="true" /></span><span className="brand-name">Material<span>Accountability</span></span></Link><div><span className="eyebrow">PRECISION AT EVERY HANDOFF</span><h2>Every piece<br />accounted for.</h2><p>Know what left, what came back, and where your records differ. Independent workshop statements. A clear physical material position.</p><WorkflowIllustration /></div><footer>Built for manufacturers and their processing partners.</footer></aside><main id="main" className="auth-page">{children}<p className="auth-intro">Workshop operator? Open the shared challan link from your manufacturer.</p></main></div>;
}
