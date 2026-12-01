import { TableSkeleton } from "@/components/presentation";
export default function Loading() { return <main id="main" className="portal"><section className="panel"><h1>Loading shared material record…</h1><p>Checking the current workshop position and permitted actions.</p><TableSkeleton label="Loading shared record…" /></section></main>; }
