import type { Overrides } from "@/lib/prefs";
import type { FixtureRole } from "@/lib/preview";
import { settingRegistry, type SettingDef } from "@/fixtures/settings";

/**
 * The settings data path (fixture mode). 3D-3 replaces these exports with the 3A settings registry
 * contract and effective-value API. The types and the evaluation rules in `@/lib/settings` stay.
 */
export const registry: readonly SettingDef[] = settingRegistry;

/** Values the (synthetic) organization layer sets for its members. */
export const orgLayer: Overrides = Object.freeze({ "tables.defaultPageSize": 25 as const });

/** Current (synthetic) revision of the organization's settings, for stale-write checks. */
export const ORG_SETTINGS_REVISION = 7;

export type { SettingDef, FixtureRole };
