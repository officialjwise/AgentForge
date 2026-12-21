"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

/**
 * A disclosure popover: a button that opens a panel next to it. Escape and an outside click close it
 * and return focus to the button; arrow keys move between items marked [data-menu-item].
 * `fixed` positions the panel against the viewport so a scrolling container (a table) cannot clip it.
 */
export function Popover({
  label,
  trigger,
  triggerClassName,
  children,
  align = "right",
  placement = "below",
  fixed = false,
  panelLabel,
  panelClassName,
}: {
  label: string;
  trigger: ReactNode;
  triggerClassName: string;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  placement?: "below" | "above";
  fixed?: boolean;
  panelLabel: string;
  panelClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties | undefined>(undefined);
  const panelId = useId();
  const triggerId = useId();
  const root = useRef<HTMLDivElement>(null);
  // Closing by Escape or a chosen item returns focus to the trigger. Looked up by id so the
  // callback handed to children reads no ref during render.
  const close = useCallback(() => {
    setOpen(false);
    document.getElementById(triggerId)?.focus();
  }, [triggerId]);

  const toggle = () => {
    if (!open && fixed) {
      const r = document.getElementById(triggerId)?.getBoundingClientRect();
      if (r) {
        const s: CSSProperties = { position: "fixed" };
        if (placement === "above") s.bottom = window.innerHeight - r.top + 6;
        else s.top = r.bottom + 6;
        if (align === "right") s.right = Math.max(8, window.innerWidth - r.right);
        else s.left = Math.max(8, r.left);
        setStyle(s);
      }
    }
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return;
    const first = root.current?.querySelector<HTMLElement>("[data-menu-item]");
    first?.focus();
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (fixed && !(root.current?.contains(e.target as Node) ?? false)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open, fixed]);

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
          const items = Array.from(
            root.current?.querySelectorAll<HTMLElement>("[data-menu-item]") ?? [],
          );
          if (!items.length) return;
          const i = items.indexOf(document.activeElement as HTMLElement);
          const next =
            e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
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
        onClick={toggle}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={panelId}
          className={`popover${panelClassName ? ` ${panelClassName}` : ""}`}
          data-align={align}
          data-placement={placement}
          role="group"
          aria-label={panelLabel}
          style={fixed ? style : undefined}
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
