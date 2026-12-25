import type { Capability } from "./capabilities";
import { RESERVED_ORG_SLUGS } from "@/lib/org-address";

/**
 * The navigation and route registry of the full-workspace preview: the 38 customer entries (the
 * coverage checklist), their groups, and every route a screen can be reached by. Server and client
 * both read it: the catch-all page resolves a URL here, the shell builds navigation, breadcrumbs and
 * the command palette from it, and the e2e suite iterates it.
 */

export type GroupId =
  "primary" | "activity" | "development" | "security" | "operations" | "settings" | "account";

export interface NavGroupDef {
  id: GroupId;
  label: string;
}

/**
 * Navigation groups. "primary" entries are in the short sidebar (New task, Projects, Agents, and Home
 * through the brand link); the activity, development, security and operations groups open from More
 * or Search and have their own subnavigation; "settings" entries are sections of the Settings dialog.
 */
export const GROUPS: readonly NavGroupDef[] = [
  { id: "primary", label: "Workspace" },
  { id: "activity", label: "Activity" },
  { id: "development", label: "Development" },
  { id: "security", label: "Security & Forensics" },
  { id: "operations", label: "Operations" },
  { id: "settings", label: "Settings" },
  { id: "account", label: "Account" },
];

/** Groups listed in the More menu, in order. */
export const MORE_GROUPS: readonly GroupId[] = [
  "activity",
  "development",
  "security",
  "operations",
];

export interface EntryDef {
  /** Stable id; also the key of the entry's icon. */
  id: string;
  number: number;
  group: GroupId;
  label: string;
  kind: "page" | "action";
  /** Path inside the organization ("" is the organization home), or an absolute account path. */
  path: string;
  scope: "org" | "account";
  capability: Capability | null;
  /** The service that will own the real data, and the milestone that integrates it. */
  apiOwner: string;
  milestone: string;
  /** For settings entries: the Settings dialog location that shows it (section, then optional anchor). */
  settings?: string;
}

const E = (
  number: number,
  id: string,
  group: GroupId,
  label: string,
  path: string,
  capability: Capability | null,
  apiOwner: string,
  milestone: string,
  scope: "org" | "account" = "org",
  kind: "page" | "action" = "page",
  settings?: string,
): EntryDef => ({
  number,
  id,
  group,
  label,
  path,
  capability,
  apiOwner,
  milestone,
  scope,
  kind,
  ...(settings ? { settings } : {}),
});

export const ENTRIES: readonly EntryDef[] = [
  E(
    1,
    "home",
    "primary",
    "Home",
    "",
    "workspace.view",
    "Control plane (3A) + identity (3B)",
    "3D-4",
  ),
  E(
    2,
    "projects",
    "primary",
    "Projects",
    "projects",
    "workspace.view",
    "Control plane (3A)",
    "3D-4",
  ),
  E(
    3,
    "repositories",
    "development",
    "Repositories",
    "repositories",
    "workspace.view",
    "Git / MCP (Phase 5)",
    "Phase 11A",
  ),
  E(
    4,
    "activity",
    "activity",
    "Recent Activity",
    "activity",
    "workspace.view",
    "Control plane audit (3A) + automation (Phase 10)",
    "Phase 11A",
  ),
  E(
    5,
    "new-task",
    "primary",
    "New Task",
    "tasks/new",
    "tasks.create",
    "Agent runtime (Phase 6)",
    "Phase 11A",
  ),
  E(
    6,
    "conversations",
    "activity",
    "Conversations",
    "conversations",
    "workspace.view",
    "Agent runtime (Phase 6)",
    "Phase 11A",
  ),
  E(
    7,
    "agents",
    "primary",
    "Agents",
    "agents",
    "workspace.view",
    "Agent runtime (Phases 6 to 7)",
    "Phase 11A",
  ),
  E(
    8,
    "task-history",
    "activity",
    "Task History",
    "tasks",
    "workspace.view",
    "Agent runtime (Phase 6)",
    "Phase 11A",
  ),
  E(
    9,
    "changes",
    "development",
    "Code Changes",
    "changes",
    "workspace.view",
    "Git / MCP (Phase 5)",
    "Phase 11A",
  ),
  E(
    10,
    "reviews",
    "development",
    "Reviews",
    "reviews",
    "workspace.view",
    "Git / MCP (Phase 5) + approvals (5A)",
    "Phase 11A",
  ),
  E(
    11,
    "tests",
    "development",
    "Tests",
    "tests",
    "workspace.view",
    "ForgeTest (Phase 6)",
    "Phase 11A",
  ),
  E(
    12,
    "environments",
    "development",
    "Environments",
    "environments",
    "environments.view",
    "Runtime (Phase 4) + deploy (Phase 9)",
    "Phase 11A",
  ),
  E(
    13,
    "findings",
    "security",
    "Findings",
    "findings",
    "findings.view",
    "ForgeShield (Phase 8)",
    "Phase 11A",
  ),
  E(
    14,
    "investigations",
    "security",
    "Investigations",
    "investigations",
    "investigations.view",
    "Evidence API (3B) + investigation (Phase 8)",
    "Phase 11A",
  ),
  E(
    15,
    "evidence",
    "security",
    "Evidence",
    "evidence",
    "evidence.view",
    "Evidence API (3B) + forensics (Phase 2)",
    "Phase 11A",
  ),
  E(
    16,
    "timeline",
    "security",
    "Timeline",
    "timeline",
    "investigations.view",
    "Forensic correlation (Phase 2) + investigation (Phase 8)",
    "Phase 11A",
  ),
  E(
    17,
    "deployments",
    "operations",
    "Deployments",
    "deployments",
    "deployments.view",
    "ForgeDeploy (Phase 9)",
    "Phase 11A",
  ),
  E(
    18,
    "logs",
    "operations",
    "Logs",
    "logs",
    "operations.view",
    "ForgeObserve (Phase 10)",
    "Phase 11A",
  ),
  E(
    19,
    "monitoring",
    "operations",
    "Monitoring",
    "monitoring",
    "operations.view",
    "ForgeObserve (Phase 10)",
    "Phase 11A",
  ),
  E(
    20,
    "members",
    "settings",
    "Members",
    "members",
    "members.view",
    "Identity and tenancy (3B)",
    "3D-4",
    "org",
    "page",
    "people.members",
  ),
  E(
    21,
    "teams",
    "settings",
    "Teams",
    "teams",
    "members.view",
    "Identity and tenancy (3B)",
    "3D-4",
    "org",
    "page",
    "people.teams",
  ),
  E(
    22,
    "invitations",
    "settings",
    "Invitations",
    "invitations",
    "members.view",
    "Identity and tenancy (3B)",
    "3D-4",
    "org",
    "page",
    "people.invitations",
  ),
  E(
    23,
    "integrations",
    "settings",
    "Integrations",
    "integrations",
    "integrations.view",
    "MCP gateway (Phase 5) + automation (Phase 10)",
    "Phase 11A",
    "org",
    "page",
    "integrations",
  ),
  E(
    24,
    "usage",
    "settings",
    "Usage",
    "usage",
    "billing.view",
    "Metering (14C, Phase 10A)",
    "Phase 14C",
    "org",
    "page",
    "usage",
  ),
  E(
    25,
    "subscription",
    "settings",
    "Subscription",
    "billing/subscription",
    "billing.view",
    "Billing and entitlements (14C)",
    "Phase 14C",
    "org",
    "page",
    "billing.subscription",
  ),
  E(
    26,
    "invoices",
    "settings",
    "Invoices",
    "billing/invoices",
    "billing.view",
    "Billing (14C, provider-hosted)",
    "Phase 14C",
    "org",
    "page",
    "billing.invoices",
  ),
  E(
    27,
    "payment-methods",
    "settings",
    "Payment Methods",
    "billing/payment-methods",
    "billing.view",
    "Payment provider (14C, hosted)",
    "Phase 14C",
    "org",
    "page",
    "billing.payment-methods",
  ),
  E(
    28,
    "settings-general",
    "settings",
    "General",
    "settings",
    "settings.view",
    "Settings registry (3A)",
    "3D-3",
    "org",
    "page",
    "general",
  ),
  E(
    29,
    "settings-models",
    "settings",
    "Models",
    "settings/models",
    "settings.view",
    "Model gateway (Phase 6) + registry (3A)",
    "3D-3 / Phase 6",
    "org",
    "page",
    "models",
  ),
  E(
    30,
    "settings-notifications",
    "settings",
    "Notifications",
    "settings/notifications",
    "settings.view",
    "Notifications (Phase 10) + registry (3A)",
    "3D-3 / Phase 10",
    "org",
    "page",
    "notifications",
  ),
  E(
    31,
    "settings-security",
    "settings",
    "Security policy",
    "settings/security",
    "settings.view",
    "Identity (3B) + registry (3A)",
    "3D-3",
    "org",
    "page",
    "general.security",
  ),
  E(
    32,
    "settings-api",
    "settings",
    "API Access",
    "settings/api",
    "apikeys.view",
    "Identity service identities (3B)",
    "3D-4",
    "org",
    "page",
    "api",
  ),
  E(
    33,
    "profile",
    "settings",
    "Profile",
    "/account/profile",
    null,
    "Identity (3B) + identity provider",
    "3D-4",
    "account",
    "page",
    "account.profile",
  ),
  E(
    34,
    "preferences",
    "settings",
    "Appearance",
    "/account/preferences",
    null,
    "Settings registry (3A); browser storage today",
    "3D-3",
    "account",
    "page",
    "appearance",
  ),
  E(
    35,
    "sessions",
    "settings",
    "Sessions",
    "/account/sessions",
    null,
    "Identity sessions (3B)",
    "3D-4",
    "account",
    "page",
    "login.sessions",
  ),
  E(
    36,
    "organizations",
    "settings",
    "Organizations",
    "/account/organizations",
    null,
    "Identity and tenancy (3B)",
    "3D-4",
    "account",
    "page",
    "account.organizations",
  ),
  E(
    37,
    "sign-out",
    "account",
    "Sign out",
    "/auth/signed-out",
    null,
    "BFF session (11A) + identity provider",
    "3D-4",
    "account",
    "action",
  ),
  // Added by the owner's plugins and connectors brief (2026-12-23): the directory, connections and
  // reviewed actions. Live connector calls belong to the MCP gateway and connectors work.
  E(
    38,
    "plugins",
    "primary",
    "Plugins",
    "plugins",
    "integrations.view",
    "MCP gateway and connectors (Phase 5A, 5D)",
    "Phase 5",
  ),
];

/** Screen keys rendered by the organization catch-all route. */
export type ScreenKey =
  | "home"
  | "projects"
  | "project-new"
  | "project"
  | "repositories"
  | "repository"
  | "activity"
  | "task-new"
  | "tasks"
  | "task"
  | "conversations"
  | "conversation"
  | "agents"
  | "agent"
  | "changes"
  | "change"
  | "reviews"
  | "review"
  | "tests"
  | "test-run"
  | "environments"
  | "environment"
  | "findings"
  | "finding"
  | "investigations"
  | "investigation"
  | "evidence"
  | "evidence-item"
  | "timeline"
  | "deployments"
  | "deployment"
  | "logs"
  | "monitoring"
  | "members"
  | "member"
  | "teams"
  | "team"
  | "invitations"
  | "integrations"
  | "integration"
  | "usage"
  | "subscription"
  | "plan-change"
  | "invoices"
  | "invoice"
  | "payment-methods"
  | "settings"
  | "plugins"
  | "artifacts"
  | "plugin-directory"
  | "plugin-manage"
  | "plugin-actions"
  | "plugin-action"
  | "plugin"
  | "plugin-connect"
  | "issue-new";

export interface OrgRoute {
  pattern: string;
  screen: ScreenKey;
  entry: string;
  title: string;
}

export const ORG_ROUTES: readonly OrgRoute[] = [
  { pattern: "", screen: "home", entry: "home", title: "Home" },
  { pattern: "projects", screen: "projects", entry: "projects", title: "Projects" },
  { pattern: "projects/new", screen: "project-new", entry: "projects", title: "New project" },
  { pattern: "projects/:project", screen: "project", entry: "projects", title: "Project" },
  { pattern: "repositories", screen: "repositories", entry: "repositories", title: "Repositories" },
  {
    pattern: "repositories/:repo",
    screen: "repository",
    entry: "repositories",
    title: "Repository",
  },
  { pattern: "activity", screen: "activity", entry: "activity", title: "Recent activity" },
  { pattern: "tasks/new", screen: "task-new", entry: "new-task", title: "New task" },
  { pattern: "tasks", screen: "tasks", entry: "task-history", title: "Task history" },
  { pattern: "tasks/:task", screen: "task", entry: "task-history", title: "Task" },
  {
    pattern: "conversations",
    screen: "conversations",
    entry: "conversations",
    title: "Conversations",
  },
  {
    pattern: "conversations/:conversation",
    screen: "conversation",
    entry: "conversations",
    title: "Conversation",
  },
  { pattern: "agents", screen: "agents", entry: "agents", title: "Agents" },
  { pattern: "agents/:agent", screen: "agent", entry: "agents", title: "Agent" },
  { pattern: "changes", screen: "changes", entry: "changes", title: "Code changes" },
  { pattern: "changes/:change", screen: "change", entry: "changes", title: "Code change" },
  { pattern: "reviews", screen: "reviews", entry: "reviews", title: "Reviews" },
  { pattern: "reviews/:review", screen: "review", entry: "reviews", title: "Review" },
  { pattern: "tests", screen: "tests", entry: "tests", title: "Tests" },
  { pattern: "tests/:run", screen: "test-run", entry: "tests", title: "Test run" },
  { pattern: "environments", screen: "environments", entry: "environments", title: "Environments" },
  {
    pattern: "environments/:env",
    screen: "environment",
    entry: "environments",
    title: "Environment",
  },
  { pattern: "findings", screen: "findings", entry: "findings", title: "Findings" },
  { pattern: "findings/:finding", screen: "finding", entry: "findings", title: "Finding" },
  {
    pattern: "investigations",
    screen: "investigations",
    entry: "investigations",
    title: "Investigations",
  },
  {
    pattern: "investigations/:investigation",
    screen: "investigation",
    entry: "investigations",
    title: "Investigation",
  },
  { pattern: "evidence", screen: "evidence", entry: "evidence", title: "Evidence" },
  {
    pattern: "evidence/:evidence",
    screen: "evidence-item",
    entry: "evidence",
    title: "Evidence record",
  },
  { pattern: "timeline", screen: "timeline", entry: "timeline", title: "Timeline" },
  { pattern: "deployments", screen: "deployments", entry: "deployments", title: "Deployments" },
  {
    pattern: "deployments/:deployment",
    screen: "deployment",
    entry: "deployments",
    title: "Deployment",
  },
  { pattern: "logs", screen: "logs", entry: "logs", title: "Logs" },
  { pattern: "monitoring", screen: "monitoring", entry: "monitoring", title: "Monitoring" },
  { pattern: "members", screen: "members", entry: "members", title: "Members" },
  { pattern: "members/:member", screen: "member", entry: "members", title: "Member" },
  { pattern: "teams", screen: "teams", entry: "teams", title: "Teams" },
  { pattern: "teams/:team", screen: "team", entry: "teams", title: "Team" },
  { pattern: "invitations", screen: "invitations", entry: "invitations", title: "Invitations" },
  { pattern: "integrations", screen: "integrations", entry: "integrations", title: "Integrations" },
  {
    pattern: "integrations/:integration",
    screen: "integration",
    entry: "integrations",
    title: "Integration",
  },
  { pattern: "usage", screen: "usage", entry: "usage", title: "Usage" },
  {
    pattern: "billing/subscription",
    screen: "subscription",
    entry: "subscription",
    title: "Subscription",
  },
  {
    pattern: "billing/subscription/change",
    screen: "plan-change",
    entry: "subscription",
    title: "Change plan",
  },
  { pattern: "billing/invoices", screen: "invoices", entry: "invoices", title: "Invoices" },
  { pattern: "billing/invoices/:invoice", screen: "invoice", entry: "invoices", title: "Invoice" },
  {
    pattern: "billing/payment-methods",
    screen: "payment-methods",
    entry: "payment-methods",
    title: "Payment methods",
  },
  { pattern: "settings", screen: "settings", entry: "settings-general", title: "General settings" },
  {
    pattern: "settings/models",
    screen: "settings",
    entry: "settings-models",
    title: "Model settings",
  },
  {
    pattern: "settings/notifications",
    screen: "settings",
    entry: "settings-notifications",
    title: "Notification settings",
  },
  {
    pattern: "settings/security",
    screen: "settings",
    entry: "settings-security",
    title: "Security settings",
  },
  { pattern: "settings/api", screen: "settings", entry: "settings-api", title: "API access" },
  { pattern: "plugins", screen: "plugins", entry: "plugins", title: "Plugins" },
  { pattern: "artifacts", screen: "artifacts", entry: "plugins", title: "Artifacts" },
  {
    pattern: "plugins/directory",
    screen: "plugin-directory",
    entry: "plugins",
    title: "Plugin directory",
  },
  { pattern: "plugins/manage", screen: "plugin-manage", entry: "plugins", title: "Manage plugins" },
  {
    pattern: "plugins/actions",
    screen: "plugin-actions",
    entry: "plugins",
    title: "Actions to review",
  },
  {
    pattern: "plugins/actions/:action",
    screen: "plugin-action",
    entry: "plugins",
    title: "Review an action",
  },
  { pattern: "plugins/:plugin", screen: "plugin", entry: "plugins", title: "Plugin" },
  {
    pattern: "plugins/:plugin/connect",
    screen: "plugin-connect",
    entry: "plugins",
    title: "Connect a plugin",
  },
  {
    pattern: "repositories/:repo/issues/new",
    screen: "issue-new",
    entry: "repositories",
    title: "New issue",
  },
];

export interface RouteMatch {
  route: OrgRoute;
  params: Record<string, string>;
}

const SEGMENT = /^[a-z0-9][a-z0-9-]{0,80}$/;

/** Matches the path segments after the organization. Unknown or malformed paths return null. */
export function matchOrgRoute(segments: readonly string[]): RouteMatch | null {
  if (!segments.every((s) => SEGMENT.test(s))) return null;
  // Static patterns win over parameters (projects/new before projects/:project).
  const candidates = [...ORG_ROUTES].sort(
    (a, b) => Number(a.pattern.includes(":")) - Number(b.pattern.includes(":")),
  );
  for (const route of candidates) {
    const parts = route.pattern === "" ? [] : route.pattern.split("/");
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const seg = segments[i]!;
      if (part.startsWith(":")) params[part.slice(1)] = seg;
      else if (part !== seg) {
        ok = false;
        break;
      }
    }
    if (ok) return { route, params };
  }
  return null;
}

export const ACCOUNT_SECTIONS = ["profile", "preferences", "sessions", "organizations"] as const;
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];

/** Slugs that can never be organizations because a top-level route uses them (src/lib/org-address.ts). */
export const RESERVED_SLUGS = RESERVED_ORG_SLUGS;

/**
 * Resolves an organization URL: a well-formed slug that no top-level route uses, followed by a known
 * path. Null means 404. Whether the organization exists is a separate question the browser answers.
 */
export function resolveOrgPath(
  org: string,
  path: readonly string[] | undefined,
): RouteMatch | null {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(org) || (RESERVED_SLUGS as readonly string[]).includes(org))
    return null;
  return matchOrgRoute(path ?? []);
}

export function entryById(id: string): EntryDef | undefined {
  return ENTRIES.find((e) => e.id === id);
}

export function orgHref(orgSlug: string, path: string): string {
  return path === "" ? `/${orgSlug}` : `/${orgSlug}/${path}`;
}
