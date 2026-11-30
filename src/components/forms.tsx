"use client";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
type Result = Record<string, unknown>;
export function useMutation(revision?: string) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [pending, setPending] = useState(false), [error, setError] = useState(""), [result, setResult] = useState<Result | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const busy = useRef(false), attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const blocked = conflict !== null && conflict === revision;
  async function submit(url: string, body: unknown, method = "POST", navigate?: string) {
    if (busy.current || refreshing || blocked) return null;
    busy.current = true;
    const fingerprint = JSON.stringify({ url, method, body });
    if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: crypto.randomUUID() };
    setPending(true); setError(""); setResult(null);
    try {
      const response = await fetch(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.current.key }, body: JSON.stringify(body) });
      const payload = await response.json();
      if (!response.ok) {
        if (payload.error?.code === "REVISION_CONFLICT") setConflict(revision ?? "");
        const issues = Array.isArray(payload.error?.issues) ? payload.error.issues.map((i: { path: string; message: string }) => `${i.path || "Form"}: ${i.message}`).join(" ") : "";
        setError(`${payload.error?.message ?? "Request failed. Review your entries and retry."}${issues ? ` ${issues}` : ""}`); return null;
      }
      setConflict(null); setResult(payload.data);
      startRefresh(() => { if (navigate) router.push(navigate.replace(":id", payload.data.challanId ?? payload.data.workshopId ?? "")); router.refresh(); });
      return payload.data as Result;
    } catch { setError("The outcome is unknown because the connection was interrupted. Retry unchanged entries to check the same operation safely."); return null; }
    finally { busy.current = false; setPending(false); }
  }
  return { pending: pending || refreshing, error, result, submit, blocked, conflict, refresh: () => startRefresh(() => router.refresh()) };
}
export function Feedback({ state }: { state: Pick<ReturnType<typeof useMutation>, "error" | "result"> & Partial<Pick<ReturnType<typeof useMutation>, "blocked" | "conflict" | "refresh">> }) {
  const [copied, setCopied] = useState("");
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state.error || state.result) message.current?.focus(); }, [state.error, state.result]);
  return <div ref={message} tabIndex={-1} className="feedback min-w-0">
    {state.error && <div className="notice error" role="alert"><p>{state.error}</p>{state.conflict !== null && state.conflict !== undefined && <><p>{state.blocked ? "This record changed in another session. Load its current position, keep your entries, then review the new balance and submit again." : "Current record loaded. Your entries are retained. Review them against the updated position before submitting again."}</p><button type="button" onClick={state.refresh}>Load current record</button></>}</div>}
    {state.result && <div className="notice success" role="status">Recorded successfully.{typeof state.result.submissionId === "string" && <div>Submission reference: <code>{state.result.submissionId}</code>. It is also saved in your submission history.</div>}
      {Array.isArray(state.result.validationIssues) && state.result.validationIssues.length > 0 && <p>The draft still needs review before confirmation.</p>}
      {Array.isArray(state.result.warnings) && state.result.warnings.map((w, i) => <p key={i}>{String((w as { message: string }).message)}</p>)}
      {typeof state.result.shareUrl === "string" && <label className="share">Copy this workshop link now. It is displayed once.<input aria-label="Workshop access link" readOnly value={state.result.shareUrl} onFocus={e => e.target.select()} /><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(String(state.result!.shareUrl)); setCopied("Link copied."); } catch { setCopied("Select and copy the link from the field above."); } }}>Copy link</button><span role="status">{copied}</span></label>}
      {state.result.replayed === true && !state.result.shareUrl && state.result.grantId != null && <p>The original result was replayed. A link secret cannot be recovered; replace the grant to obtain a new link.</p>}</div>}
  </div>;
}
export type Field = { name: string; label: string; type?: "text" | "date" | "email" | "textarea" | "select"; required?: boolean; defaultValue?: string; options?: { value: string; label: string }[]; hint?: string; maxLength?: number; inputMode?: "decimal" | "numeric"; disabled?: boolean };
export function MutationForm({ url, method = "POST", fields = [], fixed = {}, label, confirm, navigate, transform, className = "", disabled = false, preview, resetOnSuccess = false }: {
  url: string; method?: string; fields?: Field[]; fixed?: Record<string, unknown>; label: string; confirm?: string; navigate?: string; transform?: (values: Record<string, string>) => unknown; className?: string; disabled?: boolean; preview?: (values: Record<string, string>) => ReactNode; resetOnSuccess?: boolean;
}) {
  const state = useMutation(typeof fixed.expectedRevision === "string" ? fixed.expectedRevision : undefined);
  const form = useRef<HTMLFormElement>(null), dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const currentValues = () => Object.fromEntries(new FormData(form.current!)) as Record<string, string>;
  const commit = async () => { const v = currentValues(); dialog.current?.close(); const saved = await state.submit(url, transform ? transform(v) : { ...fixed, ...v }, method, navigate); if (saved && resetOnSuccess) { form.current?.reset(); setValues({}); } };
  return <form ref={form} aria-label={label} aria-busy={state.pending} className={`mutation-form ${className}`} onChange={() => setValues(currentValues())} onSubmit={async e => {
    e.preventDefault(); if (state.pending || state.blocked || disabled) return;
    setValues(currentValues()); if (confirm) dialog.current?.showModal(); else await commit();
  }}>
    {fields.map(f => <label key={f.name}>{f.label}{f.required && <span aria-hidden="true"> *</span>}
      {f.type === "select" ? <select aria-label={f.label} aria-describedby={f.hint ? `${titleId}-${f.name}` : undefined} name={f.name} required={f.required} disabled={f.disabled || state.pending} defaultValue={f.defaultValue ?? ""}>{f.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        : f.type === "textarea" ? <textarea aria-label={f.label} aria-describedby={f.hint ? `${titleId}-${f.name}` : undefined} name={f.name} required={f.required} disabled={state.pending} defaultValue={f.defaultValue} maxLength={f.maxLength ?? (f.name === "reason" || f.name === "note" ? 1000 : 2000)} />
        : <input aria-label={f.label} aria-describedby={f.hint ? `${titleId}-${f.name}` : undefined} name={f.name} type={f.type ?? "text"} required={f.required} defaultValue={f.defaultValue} disabled={state.pending} maxLength={f.maxLength ?? 2000} inputMode={f.inputMode ?? (f.name.toLowerCase().includes("quantity") || f.name === "unitMaterialValue" ? "decimal" : undefined)} autoComplete={f.name === "submittedByName" ? "name" : "off"} />}
      {f.hint && <small id={`${titleId}-${f.name}`}>{f.hint}</small>}
    </label>)}
    {preview && <div className="advisory" aria-live="polite">{preview({ ...Object.fromEntries(fields.map(f => [f.name, f.defaultValue ?? f.options?.[0]?.value ?? ""])), ...values })}</div>}
    <button disabled={state.pending || state.blocked || disabled} className="primary" type="submit">{state.pending ? "Saving…" : label}</button><Feedback state={state} />
    {confirm && <dialog ref={dialog} aria-labelledby={titleId} className="confirmation" onKeyDown={event => {
      if (event.key !== "Tab") return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")], first = controls[0], last = controls.at(-1);
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    }}><h2 id={titleId}>Review: {label}</h2><p>{confirm}</p><dl>{fields.filter(f => values[f.name] && !f.disabled).map(f => <div className="review-field" key={f.name}><dt>{f.label}</dt><dd>{f.options?.find(o => o.value === values[f.name])?.label ?? values[f.name]}</dd></div>)}</dl>{preview && <div className="advisory">{preview(values)}</div>}<div className="actions"><button type="button" autoFocus onClick={() => dialog.current?.close()}>Back to form</button><button type="button" className="primary" disabled={state.pending} onClick={commit}>Confirm and record</button></div></dialog>}
  </form>;
}
