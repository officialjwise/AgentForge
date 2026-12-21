"use client";

import { useSyncExternalStore } from "react";

/**
 * Personal interface preferences, keyed by the namespaced settings keys of the design (section 2).
 *
 * SOURCE OF TRUTH (3D-1 fixture mode): this browser's localStorage, key `af-web-prefs`, which holds
 * only the user's explicit overrides. The effective value is computed from layers:
 * built-in default < organization layer < personal override. That is a stand-in for the product
 * design: once the 3A settings API exists (3D-3), the server is the single source of truth for these
 * keys and this module becomes a cache of effective values. The organization layer differs per
 * organization, so screens that need it (rows per page) combine it with `useOverrides()` themselves. The key names do not change. The store
 * holds nothing but these four UI values, so nothing here is a secret, a policy or a role decision.
 */
export { PREFS_STORAGE_KEY } from "./prefs-keys";
import { PREFS_STORAGE_KEY } from "./prefs-keys";

export type ThemePref = "dark" | "light" | "system";
export type Density = "comfortable" | "compact";
export type PageSize = 10 | 25 | 50;

export interface Prefs {
  "ui.theme": ThemePref;
  "ui.density": Density;
  "ui.sidebar.collapsed": boolean;
  "tables.defaultPageSize": PageSize;
}
export type PrefKey = keyof Prefs;
/** The user's explicit choices. A missing key means "not set": the value is inherited. */
export type Overrides = Partial<Prefs>;

export const DEFAULT_PREFS: Readonly<Prefs> = Object.freeze({
  "ui.theme": "dark",
  "ui.density": "comfortable",
  "ui.sidebar.collapsed": false,
  "tables.defaultPageSize": 10,
});

export const THEMES: readonly ThemePref[] = ["dark", "light", "system"];
export const DENSITIES: readonly Density[] = ["comfortable", "compact"];
export const PAGE_SIZES: readonly PageSize[] = [10, 25, 50];

/** Parses stored text defensively: unknown keys are dropped and invalid values are ignored (not guessed). */
export function parseOverrides(raw: string | null): Overrides {
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null) return {};
  const record = value as Record<string, unknown>;
  const out: Overrides = {};
  const theme = record["ui.theme"];
  if (typeof theme === "string" && (THEMES as readonly string[]).includes(theme)) {
    out["ui.theme"] = theme as ThemePref;
  }
  const density = record["ui.density"];
  if (typeof density === "string" && (DENSITIES as readonly string[]).includes(density)) {
    out["ui.density"] = density as Density;
  }
  if (typeof record["ui.sidebar.collapsed"] === "boolean") {
    out["ui.sidebar.collapsed"] = record["ui.sidebar.collapsed"];
  }
  const size = record["tables.defaultPageSize"];
  if (typeof size === "number" && (PAGE_SIZES as readonly number[]).includes(size)) {
    out["tables.defaultPageSize"] = size as PageSize;
  }
  return out;
}

/** default < organization layer < personal override. */
export function effectivePrefs(overrides: Overrides, org: Overrides): Prefs {
  return { ...DEFAULT_PREFS, ...org, ...overrides };
}

export function resolveTheme(pref: ThemePref, systemPrefersLight: boolean): "dark" | "light" {
  if (pref === "system") return systemPrefersLight ? "light" : "dark";
  return pref;
}

/**
 * The shell layout for a viewport width. Below 768 px there is no sidebar (a drawer opens from the menu
 * button); from 768 to 1023 px the sidebar is an icon rail and expanding it opens the drawer, so the
 * desktop preference is never overwritten by a narrow window; from 1024 px the personal preference
 * decides between the full sidebar and the rail. ThemeScript computes the same value before paint.
 */
export type ShellLayout = "phone" | "rail" | "full";
export const PHONE_MAX = 767.98;
export const TABLET_MAX = 1023.98;

export function shellLayout(width: number, collapsed: boolean): ShellLayout {
  if (width <= PHONE_MAX) return "phone";
  if (width <= TABLET_MAX) return "rail";
  return collapsed ? "rail" : "full";
}

/** Applies effective prefs to the document root. The pre-paint script in ThemeScript does the same on first load. */
export function applyPrefs(prefs: Prefs): void {
  const root = document.documentElement;
  const light = window.matchMedia("(prefers-color-scheme: light)").matches;
  root.setAttribute("data-theme", resolveTheme(prefs["ui.theme"], light));
  root.setAttribute("data-theme-pref", prefs["ui.theme"]);
  root.setAttribute("data-density", prefs["ui.density"]);
  root.setAttribute("data-sidebar", prefs["ui.sidebar.collapsed"] ? "collapsed" : "expanded");
  root.setAttribute("data-layout", shellLayout(window.innerWidth, prefs["ui.sidebar.collapsed"]));
}

const SERVER_OVERRIDES: Overrides = Object.freeze({});
const NO_ORG_LAYER: Overrides = Object.freeze({});
const SERVER_EFFECTIVE: Prefs = effectivePrefs(SERVER_OVERRIDES, NO_ORG_LAYER);

let cachedRaw: string | null | undefined;
let cachedOverrides: Overrides = SERVER_OVERRIDES;
let cachedEffective: Prefs = SERVER_EFFECTIVE;
const listeners = new Set<() => void>();

function refresh(): void {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PREFS_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedOverrides = parseOverrides(raw);
    cachedEffective = effectivePrefs(cachedOverrides, NO_ORG_LAYER);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PREFS_STORAGE_KEY || event.key === null) {
      refresh();
      applyPrefs(cachedEffective);
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function commit(next: Overrides): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    refresh();
  } catch {
    // Storage may be unavailable (private mode). The change still applies for this page load.
    cachedRaw = undefined;
    cachedOverrides = next;
    cachedEffective = effectivePrefs(next, NO_ORG_LAYER);
  }
  applyPrefs(cachedEffective);
  listeners.forEach((listener) => listener());
}

/** Writes one personal override. Other tabs hear the storage event. */
export function setPref<K extends PrefKey>(key: K, value: Prefs[K]): void {
  refresh();
  commit({ ...cachedOverrides, [key]: value });
}

/** Removes the personal override, so the key inherits again (organization layer, then default). */
export function resetPref(key: PrefKey): void {
  refresh();
  const next = { ...cachedOverrides };
  delete next[key];
  commit(next);
}

function getEffective(): Prefs {
  refresh();
  return cachedEffective;
}
function getOverrides(): Overrides {
  refresh();
  return cachedOverrides;
}

/** Re-applies the saved appearance to the document, discarding any unsaved live preview. */
export function restoreAppearance(): void {
  refresh();
  applyPrefs(cachedEffective);
}

/** Effective values (what the interface uses). */
export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, getEffective, () => SERVER_EFFECTIVE);
}
/** The explicit personal overrides (what the settings page uses to show inherited vs overridden). */
export function useOverrides(): Overrides {
  return useSyncExternalStore(subscribe, getOverrides, () => SERVER_OVERRIDES);
}
