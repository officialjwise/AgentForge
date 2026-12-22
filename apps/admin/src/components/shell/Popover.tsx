"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

/**
 * A disclosure popover: a button that opens a panel next to it. Escape and an outside click close it
 * and return focus to the button; arrow keys move between items marked [data-menu-item].
 * `fixed` positions the panel against the viewport so a scrolling container (a table) cannot clip it.
 * A fixed panel stays inside the viewport: it opens above its button when there is no room below,
 * follows the button when the page scrolls, and closes only when the button leaves the view.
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
  const side = useRef(placement);
  const panelId = useId();
  const triggerId = useId();
  const root = useRef<HTMLDivElement>(null);
  // Closing by Escape or a chosen item returns focus to the trigger. Looked up by id so the
  // callback handed to children reads no ref during render.
  const close = useCallback(() => {
    setOpen(false);
    document.getElementById(triggerId)?.focus();
  }, [triggerId]);

  /**
   * Writes a fixed panel's position next to its button, straight to the DOM (the viewport is outside
   * React). Returns false when the button has left the viewport.
   */
  const place = useCallback(
    (where: "below" | "above") => {
      const panel = document.getElementById(panelId);
      const r = document.getElementById(triggerId)?.getBoundingClientRect();
      if (!panel || !r) return false;
      side.current = where;
      const st = panel.style;
      st.position = "fixed";
      st.top = where === "below" ? `${r.bottom + 6}px` : "";
      st.bottom = where === "above" ? `${window.innerHeight - r.top + 6}px` : "";
      st.right = align === "right" ? `${Math.max(8, window.innerWidth - r.right)}px` : "";
      st.left = align === "left" ? `${Math.max(8, r.left)}px` : "";
      panel.dataset.placement = where;
      return r.bottom > 0 && r.top < window.innerHeight;
    },
    [align, panelId, triggerId],
  );

  const toggle = () => setOpen((v) => !v);

  // Before paint: place a fixed panel, above its button if it would end below the viewport and fits there.
  useLayoutEffect(() => {
    if (!open || !fixed) return;
    place(placement);
    const panel = document.getElementById(panelId);
    const button = document.getElementById(triggerId);
    if (!panel || !button || placement !== "below") return;
    const p = panel.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    if (p.bottom > window.innerHeight - 8 && b.top - p.height - 6 >= 8) place("above");
  }, [open, fixed, placement, panelId, triggerId, place]);

  useEffect(() => {
    if (!open) return;
    const first = root.current?.querySelector<HTMLElement>("[data-menu-item]");
    // Focusing must not scroll the page: a scroll would move the panel away from its button.
    first?.focus({ preventScroll: true });
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (!fixed || (root.current?.contains(e.target as Node) ?? false)) return;
      if (!place(side.current)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open, fixed, place]);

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
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        {/* The name is the hidden description followed by the visible text, so the words a user sees
            are part of what assistive technology announces (WCAG 2.5.3, Label in Name). */}
        <span className="af-sr-only">{label} </span>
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
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
