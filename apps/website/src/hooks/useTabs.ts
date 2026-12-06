"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";

/**
 * WAI-ARIA tabs with automatic activation and a roving tabindex: arrow keys move between tabs,
 * Home and End jump to the ends. Spread `tabProps(i)` on each tab button and `panelProps` on
 * the single panel.
 */
export function useTabs(count: number, initial = 0) {
  const [active, setActive] = useState(initial);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const base = useId();

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = count - 1;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = active === last ? 0 : active + 1;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = active === 0 ? last : active - 1;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = last;
    if (next !== null) {
      e.preventDefault();
      setActive(next);
      refs.current[next]?.focus();
    }
  };

  const tabProps = (i: number) => ({
    ref: (el: HTMLButtonElement | null) => {
      refs.current[i] = el;
    },
    id: `${base}-tab-${i}`,
    role: "tab" as const,
    type: "button" as const,
    "aria-selected": i === active,
    "aria-controls": `${base}-panel`,
    tabIndex: i === active ? 0 : -1,
    onClick: () => setActive(i),
    onKeyDown,
  });

  const panelProps = {
    id: `${base}-panel`,
    role: "tabpanel" as const,
    "aria-labelledby": `${base}-tab-${active}`,
    tabIndex: 0,
  };

  return { active, setActive, tabProps, panelProps };
}
