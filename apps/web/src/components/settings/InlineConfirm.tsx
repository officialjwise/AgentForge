"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@agentforge/ui/react";

/**
 * A confirmation shown in place, under the row it concerns, instead of a second dialog on top of
 * Settings. It states the impact, takes focus, and Escape or Cancel returns to the triggering button.
 */
export function InlineConfirm({
  title,
  children,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div
      ref={ref}
      className="inline-confirm"
      role="group"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <p className="font-medium" style={{ margin: 0 }}>
        {title}
      </p>
      <div className="text-sm muted">{children}</div>
      <div className="inline-confirm-actions">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant={danger ? "danger" : "primary"}
          onClick={() => {
            onConfirm();
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
