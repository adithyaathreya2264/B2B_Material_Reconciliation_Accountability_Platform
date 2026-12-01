"use client";
import { MutationForm } from "./forms";
import { Badge } from "./badge";
import { dateLabel } from "./display";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
type Connection = { connectionId: string; clientId: string; status: string; expiresAt: Date | string; requestedAt: Date | string; capabilities: string[] };
export function McpConnections({ connections }: { connections: Connection[] }) {
  const router = useRouter(), [refreshing, refresh] = useTransition();
  return <div><Badge value={connections.some(c => c.status === "APPROVED") ? "APPROVED" : "AWAITING_APPROVAL"} /><p>Connect Claude using the same manufacturer account, then ask it to run the connection probe. Refresh this page and approve the request you just initiated.</p><button type="button" disabled={refreshing} onClick={() => refresh(() => router.refresh())}>{refreshing ? "Refreshing…" : "Refresh connection requests"}</button><p>Approval permits reads and unconfirmed drafts only. A new or refreshed OAuth credential requires separate approval. Reconnect can reuse the same OAuth client; revoked credentials remain denied.</p>
    {!connections.length && <p className="empty">No connection requests yet. Ask Claude to run the probe, then refresh this page.</p>}
    {connections.map(c => <article className="grant" key={c.connectionId}><Badge value={c.status} /><p>OAuth client: <code>{c.clientId}</code></p><small>Requested {dateLabel(c.requestedAt, true)} · Expires {dateLabel(c.expiresAt, true)}</small>{c.status === "PENDING_APPROVAL" && <MutationForm url="/api/v1/integrations/mcp/approve" fixed={{ connectionId: c.connectionId }} label="Approve connection" confirm="Approve this credential for reading your workspace and creating unconfirmed drafts? Approve only a request you just initiated in Claude." />}</article>)}
    <MutationForm url="/api/v1/integrations/mcp/revoke" fixed={{}} label="Disconnect Claude access" confirm="Revoke all approved and pending Claude credentials? They cannot be reactivated. Reconnect in Claude and explicitly approve the new credential to restore access." />
  </div>;
}
