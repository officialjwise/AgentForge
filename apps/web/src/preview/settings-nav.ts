import { settingRegistry, type SettingDef } from "@/fixtures/settings";
import type { Capability } from "./capabilities";
import type { RouteMatch } from "./routes";
import {
  sectionSearchEntries,
  SETTINGS_SECTION_BASES,
  type SettingsSearchEntry,
  type SettingsSectionBase,
  type SettingsSectionId,
} from "@/lib/settings-sections";

/**
 * The preview's side of the Settings dialog: who may open each section under a sample role, the
 * mapping from the older page routes into the dialog, and the search index. The sections themselves
 * and the location format are shared with the live app (src/lib/settings-sections.ts). A plain
 * module, so server route files and unit tests can read it.
 */

export {
  formatLocation,
  parseLocation,
  searchSettings,
  SETTINGS_GROUPS,
  withSettings,
  type SettingsAnchorDef,
  type SettingsGroup,
  type SettingsLocation,
  type SettingsSearchEntry,
  type SettingsSectionId,
} from "@/lib/settings-sections";

export interface SettingsSectionDef extends SettingsSectionBase {
  /** Who may open the section in the preview; null means every signed-in person. */
  capability: Capability | null;
}

/** The preview's sample-role rule for each section (the live app asks the API instead). */
const SECTION_CAPABILITY: Readonly<Record<SettingsSectionId, Capability | null>> = {
  account: null,
  login: null,
  appearance: null,
  notifications: "settings.view",
  general: "settings.view",
  people: "members.view",
  integrations: "integrations.view",
  usage: "billing.view",
  billing: "billing.view",
  models: "settings.view",
  api: "apikeys.view",
};

export const SETTINGS_SECTIONS: readonly SettingsSectionDef[] = SETTINGS_SECTION_BASES.map((s) => ({
  ...s,
  capability: SECTION_CAPABILITY[s.id],
}));

export function sectionById(id: string): SettingsSectionDef | undefined {
  return SETTINGS_SECTIONS.find((s) => s.id === id);
}

/**
 * The older page routes for settings, people and billing now open the Settings dialog. This maps an
 * organization route to the dialog location that replaced it, or null for workspace pages.
 */
export function legacyOrgLocation(match: RouteMatch): string | null {
  const p = match.params;
  switch (match.route.screen) {
    case "members":
      return "people.members";
    case "member":
      return `people/member/${p.member}`;
    case "teams":
      return "people.teams";
    case "team":
      return `people/team/${p.team}`;
    case "invitations":
      return "people.invitations";
    case "integrations":
      return "integrations";
    case "integration":
      return `integrations/${p.integration}`;
    case "usage":
      return "usage";
    case "subscription":
      return "billing.subscription";
    case "plan-change":
      return "billing/plan-change";
    case "invoices":
      return "billing.invoices";
    case "invoice":
      return `billing/invoice/${p.invoice}`;
    case "payment-methods":
      return "billing.payment-methods";
    case "settings": {
      switch (match.route.entry) {
        case "settings-models":
          return "models";
        case "settings-notifications":
          return "notifications";
        case "settings-security":
          return "general.security";
        case "settings-api":
          return "api";
        default:
          return "general";
      }
    }
    default:
      return null;
  }
}

export const LEGACY_ACCOUNT_LOCATIONS: Record<string, string> = {
  profile: "account.profile",
  preferences: "appearance",
  sessions: "login.sessions",
  organizations: "account.organizations",
};

/* Search -------------------------------------------------------------------------------------- */

/**
 * Notification categories about an area only some roles can open. A person who can't see Billing
 * doesn't receive billing messages, so the preference is neither shown nor found for them.
 */
const CATEGORY_REQUIRES: Readonly<Record<string, SettingsSectionId>> = {
  "notifications.me.category.billing": "billing",
};

/** The section a setting's visibility also depends on, beyond its own section. */
export function settingAlsoRequires(key: string): SettingsSectionId | null {
  return CATEGORY_REQUIRES[key] ?? null;
}

/** Which dialog section shows a registry definition (organization layer), and the element id of its control. */
export function registryPlacement(def: SettingDef): {
  location: string;
  target: string;
  sectionId: SettingsSectionId;
} {
  switch (def.section) {
    case "interface":
      return { location: "appearance", target: `pref-${def.key}`, sectionId: "appearance" };
    case "personal-notifications":
      return {
        location: def.key.startsWith("notifications.me.category.")
          ? "notifications.categories"
          : "notifications.yours",
        target: `pref-${def.key}`,
        sectionId: "notifications",
      };
    case "personal-models":
      return { location: "models.yours", target: `pref-${def.key}`, sectionId: "models" };
    case "general":
      return { location: "general.defaults", target: `setting-${def.key}`, sectionId: "general" };
    case "security":
      return { location: "general.security", target: `setting-${def.key}`, sectionId: "general" };
    case "notifications":
      return {
        location: "notifications.rules",
        target: `setting-${def.key}`,
        sectionId: "notifications",
      };
    case "models":
      return { location: "models.policy", target: `setting-${def.key}`, sectionId: "models" };
    case "api":
      return { location: "api.key-policy", target: `setting-${def.key}`, sectionId: "api" };
  }
}

export function buildSearchIndex(): SettingsSearchEntry[] {
  const out: SettingsSearchEntry[] = sectionSearchEntries();
  for (const def of settingRegistry) {
    const place = registryPlacement(def);
    const section = sectionById(place.sectionId)!;
    const scope =
      def.section === "interface" || def.section.startsWith("personal")
        ? "your preference"
        : def.permittedScopes.includes("platform")
          ? "platform"
          : "organization";
    out.push({
      id: `k-${def.key}-${place.sectionId}`,
      label: def.label,
      trail: `${section.group} › ${section.label} · ${scope}`,
      location: place.location,
      target: place.target,
      kind: "setting",
      key: def.key,
      sectionId: place.sectionId,
      alsoRequires: settingAlsoRequires(def.key),
      haystack: [def.label, def.key, def.description, ...(def.keywords ?? [])]
        .join(" ")
        .toLowerCase(),
    });
  }
  // Organization settings that a person may also choose for themselves appear a second time, where
  // the personal choice is made (rows per page under Appearance, model defaults under Models).
  for (const def of settingRegistry) {
    const personal = personalPlacement(def);
    if (!personal) continue;
    const section = sectionById(personal.sectionId)!;
    out.push({
      id: `k-${def.key}-${personal.sectionId}-mine`,
      label: def.label,
      trail: `${section.group} › ${section.label} · your preference`,
      location: personal.location,
      target: personal.target,
      kind: "setting",
      key: def.key,
      sectionId: personal.sectionId,
      alsoRequires: settingAlsoRequires(def.key),
      haystack: [def.label, def.key, def.description, ...(def.keywords ?? [])]
        .join(" ")
        .toLowerCase(),
    });
  }
  return out;
}

/** Where the personal value of an organization setting with a user scope is chosen. */
export function personalPlacement(
  def: SettingDef,
): { location: string; target: string; sectionId: SettingsSectionId } | null {
  if (!def.permittedScopes.includes("user") || !def.permittedScopes.includes("organization"))
    return null;
  if (def.section === "models")
    return { location: "models.yours", target: `pref-${def.key}`, sectionId: "models" };
  return { location: "appearance", target: `pref-${def.key}`, sectionId: "appearance" };
}
