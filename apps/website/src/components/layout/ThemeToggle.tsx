"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import { THEME_STORAGE_KEY } from "./ThemeScript";

type Pref = "dark" | "light" | "system";

function apply(pref: Pref) {
  const resolved =
    pref === "system"
      ? window.matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark"
      : pref;
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-theme-pref", pref);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Storage can be unavailable (private mode); the theme still applies for this page view.
  }
}

/** Header toggle: flips between dark and light. Icon visibility is driven by CSS, not state. */
export function ThemeToggle({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        const current = document.documentElement.getAttribute("data-theme");
        apply(current === "light" ? "dark" : "light");
      }}
      className={cn(
        "inline-flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg",
        className,
      )}
    >
      <span className="sr-only">Switch between dark and light theme</span>
      <Sun aria-hidden="true" className="hidden size-[17px] dark:block" strokeWidth={1.7} />
      <Moon aria-hidden="true" className="hidden size-[17px] light:block" strokeWidth={1.7} />
    </button>
  );
}

const options: { value: Pref; label: string; Icon: typeof Sun }[] = [
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "light", label: "Light", Icon: Sun },
  { value: "system", label: "System", Icon: Monitor },
];

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme-pref"],
  });
  return () => observer.disconnect();
}

/** Footer control with all three preferences. The active option is exposed with aria-pressed. */
export function ThemeSelect() {
  const pref = useSyncExternalStore(
    subscribe,
    () => document.documentElement.getAttribute("data-theme-pref"),
    () => null,
  );
  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex items-center gap-0.5 rounded-full border border-line p-0.5"
    >
      {options.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          onClick={() => apply(value)}
          aria-pressed={pref === value}
          data-theme-option={value}
          className="theme-option inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-muted transition-colors hover:text-fg"
        >
          <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.7} />
          {label}
        </button>
      ))}
    </div>
  );
}
