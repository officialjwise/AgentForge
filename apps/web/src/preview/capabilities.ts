import type { PreviewRole } from "./types";

/**
 * Role and capability matrix of the PREVIEW. It decides only what a fixture screen shows, so Daniel
 * can experience each role. It is not authorization: in the integrated product the server decides
 * every request (3B) and the browser holds no role decision that protects anything.
 */
export const PREVIEW_ROLES: readonly PreviewRole[] = ["owner", "admin", "member", "billing", "security"];

export const ROLE_LABELS: Record<PreviewRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  billing: "Billing manager",
  security: "Security analyst",
};

export const ROLE_SUMMARIES: Record<PreviewRole, string> = {
  owner: "Everything, including billing changes and organization security.",
  admin: "Manages members, teams, integrations and settings. Views billing.",
  member: "Builds: projects, tasks, reviews, tests. No billing, no evidence.",
  billing: "Usage, subscription, invoices and payment methods. Read-only workspace.",
  security: "Findings, investigations, evidence and timelines. Read-only workspace.",
};

export const CAPABILITIES = [
  "workspace.view",
  "projects.create",
  "repos.manage",
  "tasks.create",
  "tasks.control",
  "reviews.decide",
  "tests.rerun",
  "environments.view",
  "environments.manage",
  "findings.view",
  "findings.triage",
  "investigations.view",
  "evidence.view",
  "deployments.view",
  "deployments.rollback",
  "operations.view",
  "members.view",
  "members.manage",
  "teams.manage",
  "invitations.manage",
  "integrations.view",
  "integrations.manage",
  "billing.view",
  "billing.manage",
  "settings.view",
  "settings.manage",
  "security.manage",
  "apikeys.view",
  "apikeys.manage",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const member: Capability[] = [
  "workspace.view", "projects.create", "tasks.create", "tasks.control", "reviews.decide", "tests.rerun",
  "environments.view", "findings.view", "deployments.view", "operations.view", "members.view",
  "integrations.view", "settings.view", "apikeys.view",
];
const admin: Capability[] = CAPABILITIES.filter((c) => c !== "billing.manage" && c !== "security.manage");

export const ROLE_CAPABILITIES: Record<PreviewRole, ReadonlySet<Capability>> = {
  owner: new Set(CAPABILITIES),
  admin: new Set(admin),
  member: new Set(member),
  billing: new Set<Capability>(["workspace.view", "members.view", "billing.view", "billing.manage", "settings.view"]),
  security: new Set<Capability>([
    "workspace.view", "environments.view", "findings.view", "findings.triage", "investigations.view", "evidence.view",
    "deployments.view", "operations.view", "members.view", "settings.view",
  ]),
};

export function can(role: PreviewRole, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].has(capability);
}

export function isPreviewRole(value: string | null | undefined): value is PreviewRole {
  return (PREVIEW_ROLES as readonly string[]).includes(value ?? "");
}
