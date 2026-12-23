"use client";

import { useParams, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { can as roleCan, isPreviewRole, type Capability } from "./capabilities";
import { orgHref } from "./routes";
import { usePreviewState } from "./store";
import type { Membership, Organization, PreviewData, PreviewRole } from "./types";

export const DATA_STATES = ["populated", "empty", "loading", "error", "stress"] as const;
export type DataState = (typeof DATA_STATES)[number];

export function readDataState(value: string | null): DataState {
  return (DATA_STATES as readonly string[]).includes(value ?? "")
    ? (value as DataState)
    : "populated";
}

/** Everything the preview knows about one organization, filtered so nothing crosses organizations. */
export interface Scoped {
  projects: PreviewData["projects"];
  repositories: PreviewData["repositories"];
  tasks: PreviewData["tasks"];
  conversations: PreviewData["conversations"];
  changes: PreviewData["changes"];
  reviews: PreviewData["reviews"];
  testRuns: PreviewData["testRuns"];
  environments: PreviewData["environments"];
  findings: PreviewData["findings"];
  investigations: PreviewData["investigations"];
  historicalCases: PreviewData["historicalCases"];
  evidence: PreviewData["evidence"];
  timeline: PreviewData["timeline"];
  deployments: PreviewData["deployments"];
  logs: PreviewData["logs"];
  metrics: PreviewData["metrics"];
  memberships: PreviewData["memberships"];
  teams: PreviewData["teams"];
  invitations: PreviewData["invitations"];
  integrations: PreviewData["integrations"];
  usage: PreviewData["usage"];
  entitlements: PreviewData["entitlements"];
  invoices: PreviewData["invoices"];
  paymentMethods: PreviewData["paymentMethods"];
  apiKeys: PreviewData["apiKeys"];
  activity: PreviewData["activity"];
  subscription: PreviewData["subscriptions"][number] | null;
}

/** Filters every collection to one organization. `empty` returns empty collections (first-time state). */
export function scope(data: PreviewData, orgId: string, state: DataState): Scoped {
  const empty = state === "empty";
  const f = <T extends { orgId: string }>(rows: T[]): T[] =>
    empty ? [] : rows.filter((r) => r.orgId === orgId);
  const projects = f(data.projects);
  if (state === "stress" && data.stressProject.orgId === orgId)
    projects.unshift(data.stressProject);
  return {
    projects,
    repositories: f(data.repositories),
    tasks: f(data.tasks),
    conversations: f(data.conversations),
    changes: f(data.changes),
    reviews: f(data.reviews),
    testRuns: f(data.testRuns),
    environments: f(data.environments),
    findings: f(data.findings),
    investigations: f(data.investigations),
    historicalCases: f(data.historicalCases),
    evidence: f(data.evidence),
    timeline: f(data.timeline),
    deployments: f(data.deployments),
    logs: f(data.logs),
    metrics: f(data.metrics),
    // Membership is never emptied: you are always a member of the organization you are viewing.
    memberships: data.memberships.filter(
      (m) => m.orgId === orgId && (!empty || m.userId === data.currentUserId),
    ),
    teams: f(data.teams),
    invitations: f(data.invitations),
    integrations: f(data.integrations),
    usage: f(data.usage),
    entitlements: f(data.entitlements),
    invoices: f(data.invoices),
    paymentMethods: f(data.paymentMethods),
    apiKeys: f(data.apiKeys),
    activity: f(data.activity),
    subscription: data.subscriptions.find((s) => s.orgId === orgId) ?? null,
  };
}

export interface OrgContext {
  slug: string;
  org: Organization | null;
  membership: Membership | null;
  role: PreviewRole;
  state: DataState;
  data: PreviewData;
  scoped: Scoped;
  can: (capability: Capability) => boolean;
  href: (path: string) => string;
  userName: (userId: string | null) => string;
}

/**
 * The organization in the URL, the preview role and the data state. The role comes from `?as=` when
 * present (so a link reproduces a role), otherwise from the preview store.
 */
const PERSONAL_REFUSES: ReadonlySet<Capability> = new Set(["members.manage", "invitations.manage"]);

/**
 * What the preview role may do in this organization. A personal workspace has its owner only: the
 * API refuses member and invitation changes there (`managed_organization`, reason
 * `personal_workspace`); teams are not restricted.
 */
export function orgCan(
  role: PreviewRole,
  org: Pick<Organization, "governance"> | null,
  capability: Capability,
): boolean {
  return (
    roleCan(role, capability) &&
    !(org?.governance === "personal" && PERSONAL_REFUSES.has(capability))
  );
}

export function useOrgContext(): OrgContext {
  const params = useParams<{ org?: string }>();
  const search = useSearchParams();
  const { data, session } = usePreviewState();
  const slug = typeof params.org === "string" ? params.org : session.lastOrgSlug;
  const asParam = search.get("as");
  const role: PreviewRole = isPreviewRole(asParam) ? asParam : session.role;
  const state = readDataState(search.get("state"));

  return useMemo(() => {
    const org = data.organizations.find((o) => o.slug === slug) ?? null;
    const membership = org
      ? (data.memberships.find((m) => m.orgId === org.id && m.userId === data.currentUserId) ??
        null)
      : null;
    // A new organization simply has no rows yet; forcing it empty would hide what you create in it.
    const scoped = scope(data, org && membership ? org.id : "__none__", state);
    return {
      slug,
      org,
      membership,
      role,
      state,
      data,
      scoped,
      can: (capability: Capability) => orgCan(role, org, capability),
      href: (path: string) => orgHref(slug, path),
      userName: (userId: string | null) =>
        userId ? (data.users.find((u) => u.id === userId)?.name ?? "Unknown person") : "Unassigned",
    };
  }, [data, slug, role, state]);
}
