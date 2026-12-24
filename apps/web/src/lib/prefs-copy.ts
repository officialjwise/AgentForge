import type { PrefKey } from "./prefs";

/**
 * The words for the display preferences kept on this device (`af-web-prefs`). One source for the
 * preview's settings registry and the live app's Appearance section; no API keeps these values.
 */
export const PREF_COPY: Readonly<
  Record<Exclude<PrefKey, "tables.defaultPageSize">, { label: string; description: string }>
> = {
  "ui.theme": {
    label: "Theme",
    description: "Colour scheme of the workspace. System follows the operating system.",
  },
  "ui.density": {
    label: "Density",
    description: "Row height and spacing of tables, forms and panels.",
  },
  "ui.sidebar.collapsed": {
    label: "Collapse the sidebar",
    description: "Show the navigation as an icon rail on wide screens.",
  },
};
