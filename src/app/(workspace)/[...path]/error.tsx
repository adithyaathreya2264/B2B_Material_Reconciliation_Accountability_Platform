"use client";
import Link from "next/link";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main id="main" className="auth-page"><section className="panel"><h1>Unable to load this record</h1><p>Your records have not been changed by this failed read. Check your connection and try again.</p><button onClick={reset}>Try again</button><p><Link href="/dashboard">Return to overview</Link></p></section></main>;
}
