"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType } from "react";
import { Alert, Skeleton } from "@agentforge/ui/react";
import { Denied } from "@/components/workspace/ui";
import { useOrgContext } from "@/preview/context";
import { entryById, type ScreenKey } from "@/preview/routes";
import * as development from "./development";
import * as ai from "./ai";
import * as operations from "./operations";
import * as security from "./security";
import * as workspace from "./workspace";

export interface ScreenProps {
  params: Record<string, string>;
  entryId: string;
}

/** Workspace screens. Settings, people and billing routes open the Settings dialog instead (see the page). */
const SCREENS: Partial<Record<ScreenKey, ComponentType<ScreenProps>>> = {
  home: workspace.Home,
  projects: workspace.Projects,
  "project-new": workspace.ProjectNew,
  project: workspace.ProjectDetail,
  repositories: workspace.Repositories,
  repository: workspace.RepositoryDetail,
  activity: workspace.ActivityScreen,
  "task-new": ai.TaskNew,
  tasks: ai.Tasks,
  task: ai.TaskDetail,
  conversations: ai.Conversations,
  conversation: ai.ConversationDetail,
  agents: ai.Agents,
  agent: ai.AgentDetail,
  changes: development.Changes,
  change: development.ChangeDetail,
  reviews: development.Reviews,
  review: development.ReviewDetail,
  tests: development.Tests,
  "test-run": development.TestRunDetail,
  environments: development.Environments,
  environment: development.EnvironmentDetail,
  findings: security.Findings,
  finding: security.FindingDetail,
  investigations: security.Investigations,
  investigation: security.InvestigationDetail,
  evidence: security.EvidenceList,
  "evidence-item": security.EvidenceDetail,
  timeline: security.TimelineScreen,
  deployments: operations.Deployments,
  deployment: operations.DeploymentDetail,
  logs: operations.Logs,
  monitoring: operations.Monitoring,
};

/**
 * Renders an organization screen after the preview's state and role checks: `?state=loading` and
 * `?state=error` show those states for any screen, and a role without the entry's capability sees the
 * permission denial (the server's 403 in the product).
 */
export function OrgScreen({
  screen,
  entryId,
  params,
}: {
  screen: ScreenKey;
  entryId: string;
  params: Record<string, string>;
}) {
  const ctx = useOrgContext();
  const pathname = usePathname();
  const entry = entryById(entryId);
  const title = entry?.label ?? "Page";

  if (ctx.state === "loading") {
    return (
      <div className="stack" aria-busy="true">
        <header className="page-header">
          <h1 className="page-title">{title}</h1>
        </header>
        <p className="af-sr-only" role="status">
          Loading {title}
        </p>
        <div className="af-panel" style={{ padding: "var(--af-panel-padding)" }}>
          <div className="stack" style={{ gap: "0.75rem" }}>
            <Skeleton width="40%" height="1.1rem" />
            <Skeleton width="100%" height="0.9rem" />
            <Skeleton width="92%" height="0.9rem" />
            <Skeleton width="70%" height="0.9rem" />
          </div>
        </div>
      </div>
    );
  }
  if (ctx.state === "error") {
    return (
      <div className="stack" style={{ maxWidth: "44rem" }}>
        <header className="page-header">
          <h1 className="page-title">{title}</h1>
        </header>
        <Alert tone="danger" title={`${title} could not be loaded`}>
          The preview is simulating a failed request (error code{" "}
          <span className="af-mono">service.unavailable</span>, correlation ID{" "}
          <span className="af-mono">corr_sample_0001</span>). Nothing on this page is shown from an
          earlier, possibly stale, response. <Link href={pathname}>Try again</Link>
        </Alert>
      </div>
    );
  }
  if (entry?.capability && !ctx.can(entry.capability)) {
    return <Denied what={entry.label.toLowerCase()} need={deniedReason(entry.group)} />;
  }
  const Screen = SCREENS[screen];
  return Screen ? <Screen params={params} entryId={entryId} /> : null;
}

function deniedReason(group: string): string {
  switch (group) {
    case "security":
      return "Investigations and evidence are limited to owners, admins and security analysts.";
    case "primary":
      return "Starting tasks needs a role that can build.";
    default:
      return "This page needs a role with more access.";
  }
}
