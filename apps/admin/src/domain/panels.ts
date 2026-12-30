import { participates } from "./matrix";
import type { RoleId } from "./roles";

/**
 * The panel registry: the single source for navigation, direct-URL access checks and the build
 * report (prompt 11C section 9). Each panel names the matrix rows that make it visible, the service
 * (operator port) that must supply its data, the phase that owns that service and how far it is.
 * Every panel runs on fixtures in the preview build. In the integrated build a panel without a
 * connected service says so and shows no data.
 */
export type PanelId =
  | "overview"
  | "approvals"
  | "staff"
  | "organizations"
  | "configuration"
  | "audit"
  | "access"
  | "recovery"
  | "infrastructure"
  | "security"
  | "finance"
  | "ai_operations"
  | "releases"
  | "support"
  | "walkthroughs";

/**
 * - `connected`: the integrated console reads and changes the service's data;
 * - `not_connected`: the service is built, and this console does not read it yet;
 * - `not_built`: the service belongs to a later phase.
 */
export type ServiceState = "connected" | "not_connected" | "not_built";

export interface Panel {
  id: PanelId;
  label: string;
  href: string;
  group: "Governance" | "Operations" | "Business" | "Session";
  /** Matrix rows; any verb on any of them makes the panel visible. */
  rows: number[];
  service: string;
  owningPhase: string;
  serviceState: ServiceState;
  /** e2e spec that covers the panel. */
  test: string;
}

export const PANELS: readonly Panel[] = [
  {
    id: "overview",
    label: "Overview",
    href: "/",
    group: "Governance",
    rows: [1],
    service: "Governance views and platform aggregates",
    owningPhase: "3C (aggregates from real monitoring: 10A)",
    serviceState: "not_connected",
    test: "e2e/roles.spec.ts",
  },
  {
    id: "approvals",
    label: "Approvals",
    href: "/approvals",
    group: "Governance",
    rows: [4, 6, 7, 8, 10, 11, 13, 15, 16, 20, 23, 26, 28, 31, 32, 33, 36, 37, 40, 44, 48, 50],
    service: "Approval engine and approvals inbox",
    owningPhase: "3C",
    serviceState: "connected",
    test: "e2e/journeys.spec.ts",
  },
  {
    id: "staff",
    label: "Staff and roles",
    href: "/staff",
    group: "Governance",
    rows: [7, 8],
    service: "Staff realm, platform grants",
    owningPhase: "3C",
    serviceState: "not_connected",
    test: "e2e/journeys.spec.ts",
  },
  {
    id: "organizations",
    label: "Organizations",
    href: "/organizations",
    group: "Governance",
    rows: [2, 3, 4],
    service: "Tenant administration (operational metadata)",
    owningPhase: "3C",
    serviceState: "not_connected",
    test: "e2e/roles.spec.ts",
  },
  {
    id: "configuration",
    label: "Configuration",
    href: "/configuration",
    group: "Governance",
    rows: [19, 20, 35, 36, 43, 44, 45, 46],
    service: "Versioned configuration and flags over the settings registry",
    owningPhase: "3A registry contract, 3C",
    serviceState: "not_connected",
    test: "e2e/configuration.spec.ts",
  },
  {
    id: "audit",
    label: "Audit trail",
    href: "/audit",
    group: "Governance",
    rows: [49, 50],
    service: "Platform audit trail, chain and anchor status",
    owningPhase: "3C",
    serviceState: "not_connected",
    test: "e2e/journeys.spec.ts",
  },
  {
    id: "access",
    label: "Delegated access",
    href: "/access",
    group: "Governance",
    rows: [27, 28],
    service: "Delegated-access and break-glass grants",
    owningPhase: "3C",
    serviceState: "not_connected",
    test: "e2e/journeys.spec.ts",
  },
  {
    id: "recovery",
    label: "Bootstrap and recovery",
    href: "/recovery",
    group: "Governance",
    rows: [51],
    service: "Bootstrap ceremony and governed recovery (outside the console)",
    owningPhase: "3C",
    serviceState: "not_connected",
    test: "e2e/roles.spec.ts",
  },
  {
    id: "infrastructure",
    label: "Infrastructure",
    href: "/infrastructure",
    group: "Operations",
    rows: [17, 18, 19, 20, 21, 22, 23, 24, 45, 46],
    service: "Backends, fleet and pools operator port",
    owningPhase: "4D, 9C-5",
    serviceState: "not_built",
    test: "e2e/journeys.spec.ts",
  },
  {
    id: "security",
    label: "Security",
    href: "/security",
    group: "Operations",
    rows: [35, 36, 37, 38],
    service: "Policy defaults, tool registry, abuse and incident queues",
    owningPhase: "5A, 8A",
    serviceState: "not_connected",
    test: "e2e/roles.spec.ts",
  },
  {
    id: "ai_operations",
    label: "AI operations",
    href: "/ai-operations",
    group: "Operations",
    rows: [10, 11, 12, 13, 14, 15, 16],
    service: "Model, provider, routing and agent version activation",
    owningPhase: "6A, 7B",
    serviceState: "not_built",
    test: "e2e/journeys.spec.ts",
  },
  {
    id: "releases",
    label: "Releases",
    href: "/releases",
    group: "Operations",
    rows: [39, 40, 41],
    service: "Release metadata, channels and revocation",
    owningPhase: "14D",
    serviceState: "not_built",
    test: "e2e/roles.spec.ts",
  },
  {
    id: "support",
    label: "Support",
    href: "/support",
    group: "Operations",
    rows: [27, 47],
    service: "Support tickets and redacted diagnostics",
    owningPhase: "14B (tickets), 3C (consent grants)",
    serviceState: "not_connected",
    test: "e2e/journeys.spec.ts",
  },
  {
    id: "finance",
    label: "Finance",
    href: "/finance",
    group: "Business",
    rows: [31, 32, 33, 34],
    service: "Plans, entitlements, ledger, cost and margin",
    owningPhase: "14C, 9C-5",
    serviceState: "not_built",
    test: "e2e/journeys.spec.ts",
  },
  {
    id: "walkthroughs",
    label: "Session walkthroughs",
    href: "/walkthroughs",
    group: "Session",
    rows: [1],
    service: "Staff realm sign-in, step-up and session handling",
    owningPhase: "3C, 3E-4",
    serviceState: "not_built",
    test: "e2e/walkthroughs.spec.ts",
  },
];

export function panel(id: PanelId): Panel {
  const p = PANELS.find((x) => x.id === id);
  if (!p) throw new Error(`unknown panel ${id}`);
  return p;
}

/**
 * True when any held role has any verb on any of the panel's rows, or takes part in the ceremony
 * on row 51 (the Platform Owner sees bootstrap and recovery without holding an API verb there).
 */
export function panelVisible(roles: readonly RoleId[], id: PanelId): boolean {
  return panel(id).rows.some((row) => participates(roles, row));
}

export function panelForPath(pathname: string): Panel | undefined {
  if (pathname === "/") return panel("overview");
  return [...PANELS]
    .filter((p) => p.href !== "/")
    .sort((a, b) => b.href.length - a.href.length)
    .find((p) => pathname === p.href || pathname.startsWith(`${p.href}/`));
}
