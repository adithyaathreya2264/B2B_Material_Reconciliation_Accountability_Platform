"use client";
import { useState } from "react";
export function CopyText({ value, label }: { value: string; label: string }) {
  const [message, setMessage] = useState("");
  return <label>{label}<input readOnly value={value} onFocus={event => event.target.select()} /><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(value); setMessage("Copied."); } catch { setMessage("Select the text above and copy it."); } }}>Copy {label.toLowerCase()}</button><span role="status">{message}</span></label>;
}
