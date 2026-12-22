"use client";

import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
} from "react";

type Side = "right" | "bottom" | "top";

/**
 * A small text tooltip for icon-only controls. The control keeps its own accessible name; the
 * tooltip repeats it visually and is linked by aria-describedby only when it adds information.
 * It appears on hover and keyboard focus and Escape dismisses it (WCAG 1.4.13).
 */
export function Tooltip({
  label,
  children,
  side = "right",
  disabled = false,
  describe = false,
}: {
  label: string;
  children: ReactElement<Record<string, unknown>>;
  side?: Side;
  disabled?: boolean;
  /** Link the tooltip with aria-describedby (use when the label is not already the accessible name). */
  describe?: boolean;
}) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const show = useCallback(() => {
    const el = anchor.current?.firstElementChild as HTMLElement | null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (side === "right") setPos({ top: r.top + r.height / 2, left: r.right + 8 });
    else if (side === "bottom") setPos({ top: r.bottom + 6, left: r.left + r.width / 2 });
    else setPos({ top: r.top - 6, left: r.left + r.width / 2 });
  }, [side]);
  const hide = useCallback(() => setPos(null), []);

  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", hide, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hide, true);
    };
  }, [pos, hide]);

  if (disabled) return children;
  return (
    <span
      ref={anchor}
      className="tooltip-anchor"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {describe ? cloneElement(children, { "aria-describedby": id }) : children}
      {pos ? (
        <span
          id={id}
          role="tooltip"
          className="tooltip"
          data-side={side}
          style={{ top: pos.top, left: pos.left }}
          aria-hidden={describe ? undefined : true}
        >
          {label}
        </span>
      ) : describe ? (
        <span id={id} hidden>
          {label}
        </span>
      ) : null}
    </span>
  );
}
