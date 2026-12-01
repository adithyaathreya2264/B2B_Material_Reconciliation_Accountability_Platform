import type { Metadata } from "next";
import { Figtree } from "next/font/google";
import "./globals.css";
const figtree = Figtree({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-figtree",
});
// Per-request CSP nonces must also cover public landing and workshop access pages.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "B2B Material Reconciliation & Accountability Platform",
  description: "Material reconciliation and accountability for manufacturers and workshops.",
  robots: { index: false, follow: false },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={figtree.variable}><body><a className="skip" href="#main">Skip to content</a>{children}</body></html>;
}
