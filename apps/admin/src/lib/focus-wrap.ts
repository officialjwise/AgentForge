"use client";

import { useEffect } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function topModal(): HTMLDialogElement | null {
  const open = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]"));
  for (let i = open.length - 1; i >= 0; i--) {
    const d = open[i]!;
    try {
      if (d.matches(":modal")) return d;
    } catch {
      return d;
    }
  }
  return null;
}

/**
 * Keeps Tab and Shift+Tab inside the console's own modal dialogs: the navigation drawer, the
 * command palette and Settings. A native modal <dialog> makes the page inert, but Chromium still
 * lets Tab leave the last control for the browser's own interface, so a keyboard user would lose
 * their place. Mounted once by the console shell. The shared `Dialog` primitive (`.af-dialog`)
 * wraps Tab itself, so this hook leaves it alone.
 */
export function useModalFocusWrap() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.defaultPrevented) return;
      const dialog = topModal();
      if (!dialog || dialog.classList.contains("af-dialog")) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.getClientRects().length > 0,
      );
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (e.shiftKey && (!inside || active === first)) {
        last.focus();
        e.preventDefault();
      } else if (!e.shiftKey && (!inside || active === last)) {
        first.focus();
        e.preventDefault();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
}
