"use client";

import { useSyncExternalStore } from "react";
import { PREFS_STORAGE_KEY } from "./prefs-keys";

/**
 * Staff personal interface preferences (design section 2 keys ui.theme, ui.density,
 * ui.sidebar.collapsed). Only explicit overrides are stored, in this browser. These are display
 * preferences: nothing here is a policy, a role decision or a secret.
 */
export interface Prefs {
  "ui.theme": "dark" | "light" | "system";
  "ui.density": "comfortable" | "compact";
  "ui.sidebar.collapsed": boolean;
}

export const DEFAULT_PREFS: Prefs = { "ui.theme": "dark", "ui.density": "comfortable", "ui.sidebar.collapsed": false };

let cache: Prefs | null = null;
const listeners = new Set<() => void>();

function read(): Prefs {
  if (cache) return cache;
  let stored: Partial<Prefs> = {};
  try {
    stored = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    stored = {};
  }
  const theme = stored["ui.theme"];
  cache = {
    "ui.theme": theme === "light" || theme === "system" || theme === "dark" ? theme : DEFAULT_PREFS["ui.theme"],
    "ui.density": stored["ui.density"] === "compact" ? "compact" : "comfortable",
    "ui.sidebar.collapsed": stored["ui.sidebar.collapsed"] === true,
  };
  return cache;
}

export function applyToDocument(p: Prefs) {
  const d = document.documentElement;
  const resolved = p["ui.theme"] === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : p["ui.theme"];
  d.setAttribute("data-theme", resolved);
  d.setAttribute("data-theme-pref", p["ui.theme"]);
  d.setAttribute("data-density", p["ui.density"]);
  d.setAttribute("data-sidebar", p["ui.sidebar.collapsed"] ? "collapsed" : "expanded");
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

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_PREFS);
}
