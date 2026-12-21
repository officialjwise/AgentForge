"use client";

import { useSyncExternalStore } from "react";
import { PREFS_STORAGE_KEY } from "./prefs-keys";

/**
 * Staff personal interface preferences. Only explicit overrides are stored, in this browser. These
 * are display preferences: nothing here is a policy, a role decision, a platform setting or a secret.
 * Platform configuration lives in the governed configuration registry, never here.
 */
export const NOTIFY_CATEGORIES = [
  { id: "approvals", label: "Approvals awaiting my decision", prefix: ["apr-"] },
  { id: "own", label: "My proposals", prefix: ["own-"] },
  { id: "support", label: "Support tickets and consent requests", prefix: ["tkt-", "cns-"] },
  { id: "incidents", label: "Operational incidents", prefix: ["inc-"] },
  { id: "security", label: "Security events", prefix: ["sec-"] },
  { id: "finance", label: "Reconciliation", prefix: ["rec-"] },
  { id: "ai", label: "Evaluations to review", prefix: ["ev-"] },
] as const;
export type NotifyCategory = (typeof NOTIFY_CATEGORIES)[number]["id"];

export interface Prefs {
  "ui.theme": "dark" | "light" | "system";
  "ui.density": "comfortable" | "compact";
  "ui.sidebar.collapsed": boolean;
  "ui.sidebar.closedGroups": string[];
  "ui.motion": "system" | "reduce";
  "ui.links.underline": boolean;
  "notify.muted": NotifyCategory[];
}

export const DEFAULT_PREFS: Prefs = {
  "ui.theme": "dark",
  "ui.density": "comfortable",
  "ui.sidebar.collapsed": false,
  "ui.sidebar.closedGroups": [],
  "ui.motion": "system",
  "ui.links.underline": false,
  "notify.muted": [],
};

let cache: Prefs | null = null;
const listeners = new Set<() => void>();

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

function read(): Prefs {
  if (cache) return cache;
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    stored = {};
  }
  const theme = stored["ui.theme"];
  const known = new Set<string>(NOTIFY_CATEGORIES.map((c) => c.id));
  cache = {
    "ui.theme":
      theme === "light" || theme === "system" || theme === "dark"
        ? theme
        : DEFAULT_PREFS["ui.theme"],
    "ui.density": stored["ui.density"] === "compact" ? "compact" : "comfortable",
    "ui.sidebar.collapsed": stored["ui.sidebar.collapsed"] === true,
    "ui.sidebar.closedGroups": strings(stored["ui.sidebar.closedGroups"]),
    "ui.motion": stored["ui.motion"] === "reduce" ? "reduce" : "system",
    "ui.links.underline": stored["ui.links.underline"] === true,
    "notify.muted": strings(stored["notify.muted"]).filter((c): c is NotifyCategory =>
      known.has(c),
    ),
  };
  return cache;
}

export function applyToDocument(p: Prefs) {
  const d = document.documentElement;
  const resolved =
    p["ui.theme"] === "system"
      ? matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark"
      : p["ui.theme"];
  d.setAttribute("data-theme", resolved);
  d.setAttribute("data-theme-pref", p["ui.theme"]);
  d.setAttribute("data-density", p["ui.density"]);
  d.setAttribute("data-sidebar", p["ui.sidebar.collapsed"] ? "collapsed" : "expanded");
  d.setAttribute("data-motion", p["ui.motion"]);
  d.setAttribute("data-links", p["ui.links.underline"] ? "underline" : "plain");
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  const next = { ...read(), [key]: value };
  cache = next;
  try {
    const stored = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}") ?? {};
    stored[key] = value;
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Preferences still apply for this page view.
  }
  applyToDocument(next);
  for (const l of listeners) l();
}

/** Clears every stored override and returns to the defaults. */
export function resetPrefs() {
  cache = { ...DEFAULT_PREFS };
  try {
    localStorage.removeItem(PREFS_STORAGE_KEY);
  } catch {
    // Nothing stored.
  }
  applyToDocument(cache);
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_PREFS);
}
