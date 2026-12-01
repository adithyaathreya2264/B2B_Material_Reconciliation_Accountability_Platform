"use client";
import { LazyMotion, domAnimation, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { useId, type ReactNode } from "react";
export function StableValue({ value, children }: { value: string; children?: ReactNode }) {
  const reduced = useReducedMotion();
  return <LazyMotion features={domAnimation}><m.span key={value} initial={{ opacity: 0.6 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0 : .45 }} className="stable-value">{children ?? value}</m.span></LazyMotion>;
}
export function TableSkeleton({ label = "Loading records…" }: { label?: string }) {
  return <div role="status" aria-busy="true" className="table-skeleton"><span className="sr-only">{label}</span><div className="skeleton skeleton-heading" />{[0, 1, 2, 3].map(i => <div key={i} className="skeleton-row">{[0, 1, 2, 3].map(j => <span className="skeleton" key={j} />)}</div>)}</div>;
}
export function WorkflowIllustration() {
  const title = useId();
  return <svg className="workflow-illustration" viewBox="0 0 480 240" role="img" aria-labelledby={title}><title id={title}>Manufacturer and workshop keep independent records, then compare physical returns.</title><path className="movement-path" d="M106 86H374M374 158H106" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="5 7" /><path d="m366 80 8 6-8 6M114 152l-8 6 8 6" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="20" y="58" width="112" height="128" rx="12" fill="#F0F1E9" /><rect x="348" y="58" width="112" height="128" rx="12" fill="#D5F542" /><g stroke="#192018" fill="none" strokeWidth="2"><path d="M53 117V96l22 11V96l23 11v33H53zm10 10h4m10 0h4m10 0h4M385 140v-34l20-14 20 14v34zm10 0v-19h20v19" /><path d="M65 108V85h7v22" /></g><text x="76" y="164" textAnchor="middle">Manufacturer</text><text x="404" y="164" textAnchor="middle">Workshop</text><rect x="177" y="67" width="126" height="37" rx="7" fill="#192018" /><text x="240" y="90" fill="#FFFFFF" textAnchor="middle">Dispatch record</text><rect x="166" y="139" width="148" height="37" rx="7" fill="#FFFFFF" stroke="#C8CEC0" /><text x="240" y="162" textAnchor="middle">Independent returns</text><text x="240" y="218" textAnchor="middle" className="illustration-caption">Two records. One accountable material position.</text></svg>;
}
