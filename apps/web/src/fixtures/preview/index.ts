import type { PreviewData } from "@/preview/types";
import { FIXTURE_NOW } from "./time";
import {
  activity,
  integrations,
  invitations,
  memberships,
  organizations,
  profile,
  sessions,
  teams,
  users,
} from "./people";
import {
  agents,
  changes,
  conversations,
  environments,
  projects,
  repositories,
  reviews,
  stressProject,
  tasks,
  testRuns,
} from "./engineering";
import {
  apiKeys,
  deployments,
  entitlements,
  evidence,
  findings,
  historicalCases,
  investigations,
  invoices,
  logs,
  metrics,
  paymentMethods,
  plans,
  subscriptions,
  timeline,
  usage,
} from "./operations";

/**
 * The deterministic synthetic world for the full-workspace preview. Only `src/data` imports this
 * module, and only preview routes (`*.preview.tsx`) import `src/data`, so none of it is part of an
 * integrated or production build.
 */
export const previewSeed: PreviewData = {
  now: FIXTURE_NOW,
  currentUserId: "u-ada",
  organizations,
  users,
  memberships,
  teams,
  invitations,
  integrations,
  projects,
  repositories,
  agents,
  tasks,
  conversations,
  changes,
  reviews,
  testRuns,
  environments,
  findings,
  investigations,
  historicalCases,
  evidence,
  timeline,
  deployments,
  logs,
  metrics,
  plans,
  subscriptions,
  entitlements,
  usage,
  invoices,
  paymentMethods,
  apiKeys,
  sessions,
  activity,
  profile,
  orgSettings: {
    "org-northwind": {
      "tables.defaultPageSize": 25,
      "org.defaultProjectVisibility": "organization",
      "invitation.expiry": 7,
      "models.default.profile": "anthropic-balanced",
      "models.default.effort": "medium",
      // Explicit false: fallback is switched off, not merely unset.
      "models.fallback.enabled": false,
      "agents.maxConcurrentRuns": 3,
      "notifications.approvals.enabled": true,
      // Explicit zero: midnight UTC, a valid value.
      "notifications.digest.hourUtc": 0,
      "auth.mfa.requirement": "everyone",
      // Stricter than the platform's 30 minutes.
      "auth.session.idle_timeout": 20,
      "api.keys.maxLifetimeDays": 90,
      // Explicitly unset: inherits the default.
      "notifications.findings.minSeverity": null,
    },
    "org-harbor": { "models.default.effort": "low", "agents.maxConcurrentRuns": 2 },
    "org-mine": {},
    "org-orbit": { "auth.mfa.requirement": "everyone" },
  },
  orgSettingsRevision: { "org-northwind": 7, "org-harbor": 2, "org-mine": 1, "org-orbit": 4 },
  stressProject,
};
