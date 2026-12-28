"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { apiClient } from "@/api/client";
import { findMembership } from "@/api/organizations";
import { findProject, type Project } from "@/api/projects";
import { ShellFrame, type Crumb } from "@/components/shell/ShellFrame";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { plannedSection } from "@/lib/planned-sections";
import { isProjectSlug } from "@/lib/project-address";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";
import { OrganizationClosed, OrganizationNotFound } from "../organizations";
import { LiveSettingsDialog } from "../settings/LiveSettingsDialog";
import { LiveOrganizationProvider } from "../settings/organization";
import { LiveProblem, useRead, type Loaded } from "../settings/shared";
import { SessionGate, SignedInPanel, SignOutFailed, useSignOut } from "../signed-in";
import { LiveSidebar } from "./sidebar";

/**
 * The live workspace: every page of an organization (`/{org}/…`) in the workspace frame, on the
 * server's answers. It reads the session, then the person's membership of the organization at this
 * address. An organization that is not theirs, or not found, and one that is suspended or being
 * deleted, show the brand-panel page instead, and none of the organization's pages is drawn.
 */
export function LiveWorkspaceLayout({ slug, children }: { slug: string; children: ReactNode }) {
  return (
    <SessionGate>
      {(session) => (
        <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
          <OrganizationGate key={slug} slug={slug} session={session}>
            {children}
          </OrganizationGate>
        </SettingsNavProvider>
      )}
    </SessionGate>
  );
}

function OrganizationGate({
  slug,
  session,
  children,
}: {
  slug: string;
  session: Session;
  children: ReactNode;
}) {
  const [found, reload] = useRead(() => findMembership(apiClient(), slug));
  if (found.state === "done" && found.data?.status === "active")
    return (
      <LiveOrganizationProvider membership={found.data}>
        <LiveShell membership={found.data}>{children}</LiveShell>
        <LiveSettingsDialog organization={found.data} />
      </LiveOrganizationProvider>
    );
  return (
    <>
      <SignedInPanel panel="organization" session={session}>
        {found.state === "loading" ? (
          <p className="auth-note" role="status">
            Loading the organization…
          </p>
        ) : found.state === "failed" ? (
          <LiveProblem problem={found.problem} retryAfter={found.retryAfter} onRetry={reload} />
        ) : found.data === null ? (
          <OrganizationNotFound />
        ) : (
          <OrganizationClosed membership={found.data} />
        )}
      </SignedInPanel>
      <LiveSettingsDialog />
    </>
  );
}

/* The project at this address ------------------------------------------------------------------ */

interface ProjectScopeValue {
  slug: string;
  project: Loaded<Project | null>;
  /** False when the search stopped at its page limit before reading every matching project. */
  complete: boolean;
  reload: () => void;
}

const ProjectScopeContext = createContext<ProjectScopeValue | null>(null);

/**
 * The project of a project page (`/{org}/projects/{project}`), read once for the breadcrumb and the
 * page. Null when the page is not a project's.
 */
export function useProjectScope(): ProjectScopeValue | null {
  return useContext(ProjectScopeContext);
}

/**
 * Reads the project at `slug` whenever the address changes, and again on `reload`. The answer is
 * kept with the address and attempt it belongs to; until the current one arrives it is loading,
 * except that a project already read stays shown while it is read again.
 */
function useProjectLookup(orgId: string, slug: string | null): ProjectScopeValue | null {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    loaded: Loaded<Project | null>;
    complete: boolean;
  } | null>(null);
  useEffect(() => {
    if (!slug) return;
    let live = true;
    const key = `${slug}#${attempt}`;
    findProject(apiClient(), orgId, slug).then((r) => {
      if (!live) return;
      setResult({
        key,
        loaded: r.ok
          ? { state: "done", data: r.data.project }
          : { state: "failed", problem: r.problem, retryAfter: r.retryAfter },
        complete: r.ok ? r.data.complete : true,
      });
    });
    return () => {
      live = false;
    };
  }, [orgId, slug, attempt]);
  if (!slug) return null;
  // While the same project is read again, its last answer stays, so the page is not redrawn.
  const kept =
    result?.key === `${slug}#${attempt}` ||
    (result?.key.startsWith(`${slug}#`) && result.loaded.state === "done");
  return {
    slug,
    project: kept && result ? result.loaded : { state: "loading" },
    complete: kept && result ? result.complete : true,
    reload: () => setAttempt((n) => n + 1),
  };
}

/** The project address in a path under the organization, when the path is a project's page. */
export function projectSlugIn(path: string): string | null {
  const m = /^\/projects\/([^/?#]+)/.exec(path);
  if (!m?.[1]) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return isProjectSlug(slug) ? slug : null;
}

/* Projects changed: the sidebar reads its list again ------------------------------------------- */

const ProjectsChangedContext = createContext<() => void>(() => {});

/** Tells the sidebar that the organization's projects changed (created, renamed, archived). */
export function useProjectsChanged(): () => void {
  return useContext(ProjectsChangedContext);
}

/* The frame ------------------------------------------------------------------------------------- */

/** The breadcrumb after the organization's name, from where the page is. */
export function liveCrumbs(
  path: string,
  orgHref: string,
  project: ProjectScopeValue | null,
): Crumb[] {
  if (path === "/projects") return [{ label: "Projects" }];
  if (path === "/activity") return [{ label: "Recent activity" }];
  if (path === "/investigations") return [{ label: "Investigations" }];
  if (path === "/investigations/new")
    return [{ label: "Investigations", href: `${orgHref}/investigations` }, { label: "New case" }];
  if (/^\/investigations\/[^/]+$/.test(path))
    return [{ label: "Investigations", href: `${orgHref}/investigations` }, { label: "Case" }];
  const planned = /^\/[^/]+$/.test(path) ? plannedSection(path.slice(1)) : null;
  if (planned) return [{ label: planned.title }];
  if (path === "/projects/new")
    return [{ label: "Projects", href: `${orgHref}/projects` }, { label: "New project" }];
  if (project) {
    const name =
      project.project.state === "done" && project.project.data
        ? project.project.data.name
        : project.slug;
    return [{ label: "Projects", href: `${orgHref}/projects` }, { label: name }];
  }
  return [];
}

function LiveShell({ membership: m, children }: { membership: Membership; children: ReactNode }) {
  const pathname = usePathname();
  const orgHref = `/${m.slug}`;
  const path = pathname.startsWith(orgHref) ? pathname.slice(orgHref.length) : "";
  const project = useProjectLookup(m.id, projectSlugIn(path));
  return (
    <ProjectScopeContext.Provider value={project}>
      <Frame membership={m} path={path} orgHref={orgHref} pathname={pathname}>
        {children}
      </Frame>
    </ProjectScopeContext.Provider>
  );
}

interface FrameProps {
  membership: Membership;
  path: string;
  orgHref: string;
  pathname: string;
  children: ReactNode;
}

function Frame({ membership: m, path, orgHref, pathname, children }: FrameProps) {
  const project = useProjectScope();
  const out = useSignOut();
  // Bumped when the projects change, so the sidebar's list is read again.
  const [projectsRead, setProjectsRead] = useState(0);
  return (
    <ProjectsChangedContext.Provider value={() => setProjectsRead((n) => n + 1)}>
      <ShellFrame
        scopeLabel={m.name}
        crumbs={liveCrumbs(path, orgHref, project)}
        sidebar={(placement) => (
          <LiveSidebar
            membership={m}
            placement={placement}
            pathname={pathname}
            projectsRead={projectsRead}
            onSignOut={out.signOut}
            signingOut={out.busy}
          />
        )}
      >
        <SignOutFailed problem={out.failed} />
        {children}
      </ShellFrame>
    </ProjectsChangedContext.Provider>
  );
}
