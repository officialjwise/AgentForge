import { FolderPlus, History, Mail } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Badge, EmptyState, Panel, PanelHeader, buttonProps } from "@agentforge/ui/react";
import { StateGate } from "@/components/screens/StateGate";
import { StatusBadge } from "@/components/screens/StatusBadge";
import { formatRelative } from "@/lib/format";
import { readPreview, withPreview } from "@/lib/preview";

export const metadata: Metadata = { title: "Home" };

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const preview = readPreview(await searchParams);
  const canManage = preview.role !== "member";

  return (
    <StateGate preview={preview} path="/" loadingHeading="Home">
      {(data) => {
        const recent = [...data.projects]
          .filter((project) => project.status !== "archived")
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, 5);
        const attention = data.projects.filter((project) => project.status === "needs-attention");
        const firstName = data.user.name.split(" ")[0];

        return (
          <div className="stack">
            <div className="page-header">
              <div>
                <h1 className="page-title">Welcome back, {firstName}</h1>
                <p className="page-lede">
                  {recent.length > 0
                    ? "Pick up where you left off, or start something new."
                    : "Your workspace is ready. Start with a project."}
                </p>
              </div>
              <Link
                href={withPreview("/projects/new", preview)}
                {...buttonProps({ variant: "primary" })}
                style={{ color: "var(--af-color-on-accent)" }}
              >
                <FolderPlus size={16} aria-hidden="true" />
                New project
              </Link>
            </div>

            {recent.length === 0 ? (
              <EmptyState
                icon={<FolderPlus size={22} />}
                title="Create your first project"
                actions={
                  <Link
                    href={withPreview("/projects/new", preview)}
                    {...buttonProps({ variant: "primary" })}
                    style={{ color: "var(--af-color-on-accent)" }}
                  >
                    New project
                  </Link>
                }
              >
                A project holds a repository, its requirements and the work agents do on it. You can
                invite teammates once it exists.
              </EmptyState>
            ) : (
              <div className="split">
                <Panel aria-labelledby="recent-heading">
                  <PanelHeader
                    id="recent-heading"
                    title="Recent projects"
                    description="Ordered by last update."
                    actions={
                      <Link href={withPreview("/projects", preview)} {...buttonProps({ variant: "ghost", size: "sm" })}>
                        View all
                      </Link>
                    }
                  />
                  <ul className="row-list">
                    {recent.map((project) => (
                      <li key={project.id}>
                        <Link href={withPreview("/projects", preview)} className="row-link">
                          <span className="min-w-0 flex-1">
                            <span className="clamp-2 font-medium">{project.name}</span>
                            <span className="muted block truncate text-xs">
                              {project.owner} · updated {formatRelative(project.updatedAt, data.now)}
                            </span>
                          </span>
                          <StatusBadge status={project.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Panel>

                <div className="stack">
                  {canManage && data.invitations.length > 0 ? (
                    <Panel aria-labelledby="inv-heading">
                      <PanelHeader
                        id="inv-heading"
                        title="Pending invitations"
                        description="Waiting for the invitee to accept."
                        actions={<Badge tone="info">{data.invitations.length}</Badge>}
                      />
                      <ul className="row-list">
                        {data.invitations.map((invitation) => (
                          <li key={invitation.id} className="row-link" style={{ cursor: "default" }}>
                            <Mail size={16} aria-hidden="true" className="subtle flex-none" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{invitation.email}</span>
                              <span className="muted block text-xs">
                                {invitation.role} · invited by {invitation.invitedBy}
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </Panel>
                  ) : null}

                  {attention.length > 0 ? (
                    <Panel aria-labelledby="attn-heading">
                      <PanelHeader id="attn-heading" title="Needs attention" description="Projects flagged by their owners." />
                      <ul className="row-list">
                        {attention.map((project) => (
                          <li key={project.id}>
                            <Link href={withPreview("/projects", preview)} className="row-link">
                              <span className="min-w-0 flex-1 truncate font-medium">{project.name}</span>
                              <StatusBadge status={project.status} />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </Panel>
                  ) : null}

                  <Panel aria-labelledby="act-heading">
                    <PanelHeader id="act-heading" title="Recent activity" />
                    <ul className="row-list">
                      {[...data.activity]
                        .sort((a, b) => b.at.localeCompare(a.at))
                        .slice(0, 4)
                        .map((entry) => (
                          <li key={entry.id} className="row-link" style={{ cursor: "default", alignItems: "flex-start" }}>
                            <History size={16} aria-hidden="true" className="subtle mt-0.5 flex-none" />
                            <span className="min-w-0 flex-1 break-anywhere">
                              <span className="font-medium">{entry.actor}</span> {entry.summary}{" "}
                              <span className="font-medium">{entry.target}</span>
                              <span className="subtle block text-xs">{formatRelative(entry.at, data.now)}</span>
                            </span>
                          </li>
                        ))}
                    </ul>
                  </Panel>
                </div>
              </div>
            )}
          </div>
        );
      }}
    </StateGate>
  );
}
