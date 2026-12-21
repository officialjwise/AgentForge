"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A disclosure popover: a button that opens a panel below it. Escape and an outside click close it
 * and return focus to the button; arrow keys move between items marked [data-menu-item].
 */
export function Popover({
  label,
  trigger,
  triggerClassName,
  children,
  align = "right",
  panelLabel,
}: {
  label: string;
  trigger: ReactNode;
  triggerClassName: string;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  panelLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerId = useId();
  const root = useRef<HTMLDivElement>(null);
  // Closing by Escape or a chosen item returns focus to the trigger. Looked up by id so the
  // callback handed to children reads no ref during render.
  const close = useCallback(() => {
    setOpen(false);
    document.getElementById(triggerId)?.focus();
  }, [triggerId]);

  useEffect(() => {
    if (!open) return;
    const first = root.current?.querySelector<HTMLElement>("[data-menu-item]");
    first?.focus();
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div
      ref={root}
      className="popover-anchor"
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const items = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-menu-item]") ?? []);
          const i = items.indexOf(document.activeElement as HTMLElement);
          const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
          items[next]?.focus();
          e.preventDefault();
        }
      }}
    >
      <button
        id={triggerId}
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger}
      </button>
      {open ? (
        <div id={panelId} className="popover" data-align={align} role="group" aria-label={panelLabel}>
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
