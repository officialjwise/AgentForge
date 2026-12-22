import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PREFS,
  PREFS_STORAGE_KEY,
  effectivePrefs,
  parseOverrides,
  resetPref,
  resolveTheme,
  setPref,
  useOverrides,
  usePrefs,
} from "@/lib/prefs";

describe("parseOverrides", () => {
  it("returns nothing for missing, malformed or non-object input", () => {
    expect(parseOverrides(null)).toEqual({});
    expect(parseOverrides("{not json")).toEqual({});
    expect(parseOverrides("42")).toEqual({});
    expect(parseOverrides("null")).toEqual({});
  });

  it("keeps valid values, drops unknown keys and invalid values", () => {
    const raw = JSON.stringify({
      "ui.theme": "light",
      "ui.density": "tiny",
      "ui.sidebar.collapsed": false,
      "tables.defaultPageSize": 33,
      "evil.key": "<script>",
      __proto__: { polluted: true },
    });
    expect(parseOverrides(raw)).toEqual({ "ui.theme": "light", "ui.sidebar.collapsed": false });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("effectivePrefs", () => {
  it("applies default < organization layer < personal override", () => {
    expect(effectivePrefs({}, {})["tables.defaultPageSize"]).toBe(
      DEFAULT_PREFS["tables.defaultPageSize"],
    );
    expect(effectivePrefs({}, { "tables.defaultPageSize": 25 })["tables.defaultPageSize"]).toBe(25);
    expect(
      effectivePrefs({ "tables.defaultPageSize": 10 }, { "tables.defaultPageSize": 25 })[
        "tables.defaultPageSize"
      ],
    ).toBe(10);
  });
});

describe("resolveTheme", () => {
  it("follows the operating system only for 'system'", () => {
    expect(resolveTheme("system", true)).toBe("light");
    expect(resolveTheme("system", false)).toBe("dark");
    expect(resolveTheme("dark", true)).toBe("dark");
  });
});

describe("preference store", () => {
  beforeEach(() => {
    localStorage.clear();
    resetPref("ui.theme");
    resetPref("ui.density");
    resetPref("ui.sidebar.collapsed");
    resetPref("tables.defaultPageSize");
  });

  it("persists a personal preference across a reload (re-reading storage)", () => {
    act(() => setPref("ui.density", "compact"));
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}")).toMatchObject({
      "ui.density": "compact",
    });
    // A new hook instance reads from storage, as a reloaded page would.
    const { result } = renderHook(() => usePrefs());
    expect(result.current["ui.density"]).toBe("compact");
    expect(document.documentElement.getAttribute("data-density")).toBe("compact");
  });

  it("marks a key as inherited again after reset, and updates subscribers", () => {
    const { result } = renderHook(() => ({ prefs: usePrefs(), overrides: useOverrides() }));
    // The organization layer differs per organization, so the global store applies none: the default.
    expect(result.current.prefs["tables.defaultPageSize"]).toBe(
      DEFAULT_PREFS["tables.defaultPageSize"],
    );
    act(() => setPref("tables.defaultPageSize", 25));
    expect(result.current.prefs["tables.defaultPageSize"]).toBe(25);
    expect(result.current.overrides["tables.defaultPageSize"]).toBe(25);
    act(() => resetPref("tables.defaultPageSize"));
    expect(result.current.prefs["tables.defaultPageSize"]).toBe(
      DEFAULT_PREFS["tables.defaultPageSize"],
    );
    expect(result.current.overrides["tables.defaultPageSize"]).toBeUndefined();
  });

  it("stores explicit false rather than treating it as unset", () => {
    act(() => setPref("ui.sidebar.collapsed", false));
    expect(
      JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}")["ui.sidebar.collapsed"],
    ).toBe(false);
    const { result } = renderHook(() => useOverrides());
    expect(result.current["ui.sidebar.collapsed"]).toBe(false);
  });
});
