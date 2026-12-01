"use client";
import { useEffect, useState } from "react";
export function WorkshopPicker({ initial, selectedId = "", selectedName }: { initial: { _id: string; name: string; status: string }[]; selectedId?: string; selectedName?: string }) {
  const [rows, setRows] = useState(initial), [cursor, setCursor] = useState(""), [next, setNext] = useState<string | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ limit: "100", status: "ACTIVE", ...(cursor ? { cursor } : {}) });
    void fetch(`/api/v1/workshops?${params}`, { signal: controller.signal, cache: "no-store" }).then(async response => { if (!response.ok) throw new Error(); const payload = await response.json(); if (controller.signal.aborted) return; setRows(prior => [...new Map([...prior, ...payload.data].map(row => [row._id, row])).values()]); setNext(payload.meta.nextCursor); setLoading(false); setError(false); }).catch(() => { if (!controller.signal.aborted) { setLoading(false); setError(true); } });
    return () => controller.abort();
  }, [cursor, retry]);
  return <label>Workshop<select aria-label="Workshop" name="workshopId" defaultValue={selectedId}><option value="">Select a workshop</option>{selectedId && !rows.some(w => w._id === selectedId) && <option value={selectedId}>{selectedName ?? "Previously selected workshop"}</option>}{rows.map(w => <option key={w._id} value={w._id}>{w.name}{w.status === "INACTIVE" ? " (inactive)" : ""}</option>)}</select>{loading && <small role="status">Loading workshop choices…</small>}{error && <span role="alert">Unable to load workshops. <button type="button" onClick={() => { setLoading(true); setRetry(n => n + 1); }}>Try again</button></span>}{next && !loading && <button type="button" onClick={() => { setLoading(true); setCursor(next); }}>Load more workshop choices</button>}{!loading && !error && !rows.length && <small>No active workshops. Register a workshop before confirming; you can still save an incomplete draft.</small>}</label>;
}
