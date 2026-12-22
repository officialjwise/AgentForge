import { previewSeed } from "@/fixtures/preview";
import { MODEL_PROFILES } from "@/fixtures/preview/engineering";
import { safetyInvariants, settingRegistry } from "@/fixtures/settings";
import type { PreviewData } from "@/preview/types";

/**
 * The data seam of the workspace preview. Screens never import `src/fixtures`; they read the
 * preview store, which is seeded from here. When an owning service publishes its contract, the
 * matching part of the store is replaced by calls through the backend-for-frontend (3D-4, Phase 11A,
 * 14C), and the screen keeps its shape. Only preview code (`*.preview.tsx` routes and `src/preview`)
 * imports this module, so an integrated or production build contains none of it.
 */

/** The account's own organization, present in both datasets. */
export const OWN_ORG_ID = "org-mine";
export const OWN_ORG_SLUG = "my-org";
/** Where sample data starts when it is switched on. */
export const SAMPLE_ORG_SLUG = "northwind";

/** The full sample world: several organizations with projects, tasks, reviews, findings and more. */
export function loadPreviewSeed(): PreviewData {
  return structuredClone(previewSeed);
}

/**
 * A brand-new account, the default: one organization of its own on the free plan, and no projects,
 * tasks, history or other people. Every screen shows its real empty state. Catalogues that are not
 * records (plans, the agent roster) stay, because the product ships them.
 */
export function loadNewAccountSeed(): PreviewData {
  const seed = structuredClone(previewSeed);
  const own = <T extends { orgId: string }>(rows: T[]): T[] =>
    rows.filter((r) => r.orgId === OWN_ORG_ID);
  const me = seed.users.find((u) => u.id === seed.currentUserId)!;
  const neutral = { name: "You", email: "you@example.test", title: "", timezone: "UTC" };
  return {
    ...seed,
    organizations: seed.organizations.filter((o) => o.id === OWN_ORG_ID),
    users: [{ ...me, ...neutral }],
    memberships: own(seed.memberships).filter((m) => m.userId === seed.currentUserId),
    profile: { ...seed.profile, ...neutral, displayName: "You" },
    teams: [],
    invitations: [],
    integrations: own(seed.integrations),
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
    evidence: [],
    timeline: [],
    deployments: [],
    logs: [],
    metrics: [],
    subscriptions: own(seed.subscriptions),
    entitlements: own(seed.entitlements),
    usage: [],
    invoices: [],
    paymentMethods: [],
    apiKeys: [],
    sessions: seed.sessions.filter((s) => s.current),
    activity: [],
    orgSettings: { [OWN_ORG_ID]: seed.orgSettings[OWN_ORG_ID] ?? {} },
    orgSettingsRevision: { [OWN_ORG_ID]: seed.orgSettingsRevision[OWN_ORG_ID] ?? 1 },
    // ?state=stress still has its long-value project, in your own organization.
    stressProject: {
      ...seed.stressProject,
      orgId: OWN_ORG_ID,
      ownerId: seed.currentUserId,
      name: seed.stressProject.name.replace(/^Northwind\s+/, "Organization-wide "),
    },
  };
}

export { MODEL_PROFILES, safetyInvariants, settingRegistry };
