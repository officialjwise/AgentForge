"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * A technical identifier in the monospace face, truncated to fit with the full value available on
 * hover (title), to assistive technology (the text itself is complete in the DOM) and by copying.
 */
export function CopyValue({
  value,
  display,
  max = "14rem",
  label,
}: {
  value: string;
  display?: string;
  max?: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className="copy-value">
      <span className="copy-text mono" title={value} style={{ maxWidth: max }}>
        {display ?? value}
      </span>
      <button
        type="button"
        className="copy-btn"
        aria-label={`Copy ${label ?? "value"} ${value}`}
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      </button>
      <span className="af-sr-only" aria-live="polite">
        {copied ? "Copied" : ""}
      </span>
    </span>
  );
}
