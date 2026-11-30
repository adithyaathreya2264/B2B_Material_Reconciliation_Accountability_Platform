"use client";
export default function ErrorPage({ reset }: { reset: () => void }) { return <main id="main" className="portal"><section className="panel"><h1>Unable to load shared record</h1><p>The current material position is unavailable. Check your connection and retry.</p><button onClick={reset}>Try again</button></section></main>; }
