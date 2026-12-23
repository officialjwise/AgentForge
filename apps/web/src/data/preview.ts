import { previewSeed } from "@/fixtures/preview";
import { MODEL_PROFILES } from "@/fixtures/preview/engineering";
import { emptyPluginSeed, pluginCatalogue, pluginSeeds } from "@/fixtures/preview/plugins";
import { safetyInvariants, settingRegistry } from "@/fixtures/settings";
import type { PluginListing, PluginSeed } from "@/preview/plugin-types";
import type { PreviewData } from "@/preview/types";

/**
 * The data seam of the workspace preview. Screens never import `src/fixtures`; they read the
 * preview store, which is seeded from here. When an owning service publishes its contract, the
 * matching part of the store is replaced by calls through the backend-for-frontend (3D-4, Phase 11A,
 * 14C), and the screen keeps its shape. Only preview code (`*.preview.tsx` routes and `src/preview`)
 * imports this module, so an integrated or production build contains none of it.
 */

/**
 * The preview's entry address: the account's own organization in the sample data. A new account has
 * no organization there, and its entry address leads to the choice of where to work.
 */
export const OWN_ORG_ID = "org-mine";
export const OWN_ORG_SLUG = "my-org";
/** Where sample data starts when it is switched on. */
export const SAMPLE_ORG_SLUG = "northwind";
/**
 * The account's personal workspace. It exists only after the person chooses to create it (owner
 * decision P1, recorded in coordination records not yet published): the API creates it on
 * `PUT /api/v1/me/personal-workspace`, never by itself. Its address has the API's `personal-` form.
 */
export const PERSONAL_ORG_ID = "org-personal";
export const PERSONAL_ORG_SLUG = "personal-7k2m";

/** The full sample world: several organizations with projects, tasks, reviews, findings and more. */
export function loadPreviewSeed(): PreviewData {
  return structuredClone(previewSeed);
}

/**
 * A brand-new account, the default: no organization yet. It chooses a personal workspace or an
 * organization of its own; nothing is created for it. The free plan's rows for the personal workspace
 * are kept ready so that creating it gives the same result as the API. Catalogues that are not
 * records (plans, the agent roster) stay, because the product ships them.
 */
export function loadNewAccountSeed(): PreviewData {
  const seed = structuredClone(previewSeed);
  const own = <T extends { orgId: string }>(rows: T[]): T[] =>
    rows.filter((r) => r.orgId === OWN_ORG_ID);
  // The free plan's rows, ready for the personal workspace once the person creates it.
  const forPersonal = <T extends { orgId: string }>(rows: T[]): T[] =>
    own(rows).map((r) => ({ ...r, orgId: PERSONAL_ORG_ID }));
  const me = seed.users.find((u) => u.id === seed.currentUserId)!;
  const neutral = { name: "You", email: "you@example.test", title: "", timezone: "UTC" };
  return {
    ...seed,
    organizations: [],
    users: [{ ...me, ...neutral }],
    memberships: [],
    profile: { ...seed.profile, ...neutral, displayName: "You" },
    teams: [],
    invitations: [],
    integrations: forPersonal(seed.integrations),
    projects: [],
    repositories: [],
    tasks: [],
    conversations: [],
    changes: [],
    reviews: [],
    testRuns: [],
    environments: [],
    findings: [],
    investigations: [],
    historicalCases: [],
    evidence: [],
    timeline: [],
    deployments: [],
    logs: [],
    metrics: [],
    subscriptions: forPersonal(seed.subscriptions),
    entitlements: forPersonal(seed.entitlements),
    usage: [],
    invoices: [],
    paymentMethods: [],
    apiKeys: [],
    sessions: seed.sessions.filter((s) => s.current),
    activity: [],
    orgSettings: { [PERSONAL_ORG_ID]: {} },
    orgSettingsRevision: { [PERSONAL_ORG_ID]: 1 },
    // ?state=stress still has its long-value project, in the personal workspace once it exists.
    stressProject: {
      ...seed.stressProject,
      orgId: PERSONAL_ORG_ID,
      ownerId: seed.currentUserId,
      name: seed.stressProject.name.replace(/^Northwind\s+/, "Organization-wide "),
    },
  };
}

/** The preview plugin catalogue (synthetic listings; no connector is released). */
export function loadPluginCatalogue(): PluginListing[] {
  return structuredClone(pluginCatalogue);
}

/** The plugin state an organization starts with in the preview. */
export function loadPluginSeed(orgId: string): PluginSeed {
  return structuredClone(pluginSeeds[orgId] ?? emptyPluginSeed);
}

export { MODEL_PROFILES, safetyInvariants, settingRegistry };
