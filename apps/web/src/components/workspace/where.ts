import { ACCOUNT_SECTIONS, ENTRIES, GROUPS, matchOrgRoute, type EntryDef, type GroupId, type RouteMatch } from "@/preview/routes";
import type { PreviewData } from "@/preview/types";

export interface Where {
  kind: "org" | "account" | "other";
  orgSlug: string | null;
  match: RouteMatch | null;
  entry: EntryDef | null;
  group: GroupId | null;
}

/** Where a pathname is in the workspace: organization route, account section, or neither. */
export function whereIs(pathname: string): Where {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] === "account") {
    const section = segments[1] ?? "";
    const entry = (ACCOUNT_SECTIONS as readonly string[]).includes(section) ? ENTRIES.find((e) => e.id === section) ?? null : null;
    return { kind: "account", orgSlug: null, match: null, entry, group: "account" };
  }
  if (segments.length === 0 || segments[0] === "auth") return { kind: "other", orgSlug: null, match: null, entry: null, group: null };
  const match = matchOrgRoute(segments.slice(1));
  const entry = match ? ENTRIES.find((e) => e.id === match.route.entry) ?? null : null;
  return { kind: "org", orgSlug: segments[0] ?? null, match, entry, group: entry?.group ?? null };
}

export function groupLabel(id: GroupId | null): string {
  return GROUPS.find((g) => g.id === id)?.label ?? "";
}

/** A readable label for the entity a detail route shows, for breadcrumbs and titles. */
export function entityLabel(match: RouteMatch, data: PreviewData): string | null {
  const p = match.params;
  switch (match.route.screen) {
    case "project":
      return (data.projects.find((x) => x.slug === p.project) ?? (data.stressProject.slug === p.project ? data.stressProject : null))?.name ?? null;
    case "repository":
      return data.repositories.find((x) => x.id === p.repo)?.fullName ?? null;
    case "task":
      return p.task ? p.task.toUpperCase() : null;
    case "conversation":
      return data.conversations.find((x) => x.id === p.conversation)?.title ?? null;
    case "agent":
      return data.agents.find((x) => x.id === p.agent)?.name ?? null;
    case "change":
    case "review":
    case "test-run":
    case "finding":
    case "investigation":
    case "evidence-item":
    case "deployment": {
      const id = p.change ?? p.review ?? p.run ?? p.finding ?? p.investigation ?? p.evidence ?? p.deployment;
      return id ? id.toUpperCase() : null;
    }
    case "environment":
      return data.environments.find((x) => x.id === p.env)?.name ?? null;
    case "member":
      return data.users.find((x) => x.id === p.member)?.name ?? null;
    case "team":
      return data.teams.find((x) => x.id === p.team)?.name ?? null;
    case "integration":
      return data.integrations.find((x) => x.id === p.integration)?.name ?? null;
    case "invoice":
      return data.invoices.find((x) => x.id === p.invoice)?.number ?? null;
    default:
      return null;
  }
}
