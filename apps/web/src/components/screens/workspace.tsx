"use client";

import {
  ArrowRight,
  FolderKanban,
  GitBranch,
  History,
  Link2,
  Plus,
  SquarePen,
  Unlink,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  SelectField,
  TextAreaField,
  TextField,
} from "@agentforge/ui/react";
import {
  slugify,
  validateProject,
  type ProjectDraft,
  type ProjectErrors,
} from "@/lib/project-form";
import { ProblemNotice } from "@/components/ProblemNotice";
import { describeProblem, type ProblemCode } from "@/lib/problems";
import { useOrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type { ActivityItem, Project } from "@/preview/types";
import { MenuButton } from "@/components/workspace/Menu";
import {
  ConfirmDialog,
  DetailList,
  FilterSelect,
  NoResults,
  NotInOrg,
  PageHeader,
  QueryTabs,
  ResultCount,
  SearchBox,
  Status,
  Time,
  Toolbar,
} from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { TaskComposer } from "@/components/workspace/TaskComposer";
import {
  EMPTY_REPO,
  ProjectRepositoryPanel,
  REPO_FAILURES,
  RepositoryChooser,
  validateRepoChoice,
  type RepoBrief,
  type RepoErrors,
} from "@/components/plugins/repository";
import { usePlugins } from "@/preview/plugins";
import type { RepositoryChoice } from "@/preview/plugin-types";
import { useAttention, useInbox } from "@/components/workspace/Inbox";
import { ListRow, Pager, TaskRow, usePaged } from "./shared";

/* Home -------------------------------------------------------------------------------------- */

const ACTIVITY_KINDS: readonly { value: "all" | ActivityItem["kind"]; label: string }[] = [
  { value: "all", label: "All activity" },
  { value: "task", label: "Tasks" },
  { value: "change", label: "Changes" },
  { value: "review", label: "Reviews" },
  { value: "test", label: "Tests" },
  { value: "deployment", label: "Deployments" },
  { value: "finding", label: "Security" },
  { value: "member", label: "Members" },
  { value: "settings", label: "Settings" },
  { value: "project", label: "Projects" },
];

function ActivityList({ items, limit }: { items: readonly ActivityItem[]; limit?: number }) {
  const ctx = useOrgContext();
  const shown = limit ? items.slice(0, limit) : items;
  return (
    <ul className="row-list">
      {shown.map((a) => (
        <li key={a.id}>
          <Link href={ctx.href(a.href.replace(/^\//, ""))} className="activity-row">
            <span className="activity-dot" data-kind={a.kind} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block break-anywhere">
                <strong className="font-medium">{a.actor}</strong> {a.summary}
              </span>
              <span className="meta-line" style={{ marginTop: "0.125rem" }}>
                <Time iso={a.at} now={ctx.data.now} />
                {a.projectId ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="break-anywhere">
                      {ctx.scoped.projects.find((p) => p.id === a.projectId)?.name}
                    </span>
                  </>
                ) : null}
              </span>
            </span>
            <ArrowRight size={16} aria-hidden="true" className="subtle flex-none" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const HOME_SUGGESTIONS = [
  "Find and fix the flaky test in the checkout suite",
  "Explain how this repository is organized",
  "Plan a feature: export reports as CSV",
  "Review my latest change for security issues",
] as const;

export function Home() {
  const ctx = useOrgContext();
  const { scoped } = ctx;
  const { attention, recent } = useAttention();
  const inbox = useInbox();
  const [dismissed, setDismissed] = useState(false);

  if (scoped.projects.length === 0) {
    return (
      <div className="home" data-empty>
        <div className="home-hero">
          <h1 className="page-title home-title">Start with a project</h1>
          <p className="home-lede">
            A task belongs to a project, so the agent knows which repositories and limits apply.
          </p>
        </div>
        <ol className="first-steps">
          <li>
            <span className="first-step-n">1</span>
            <div>
              <p className="font-medium">Create a project</p>
              <p className="muted text-sm">A name and an identifier. Takes a minute.</p>
            </div>
            {ctx.can("projects.create") ? (
              <Link href={ctx.href("projects/new")} className="af-btn" data-variant="primary">
                <Plus size={16} aria-hidden="true" /> New project
              </Link>
            ) : (
              <span className="text-sm subtle">Ask an owner or admin</span>
            )}
          </li>
          <li>
            <span className="first-step-n">2</span>
            <div>
              <p className="font-medium">Choose how it starts</p>
              <p className="muted text-sm">
                A new repository, one you already have, or none for now. The GitHub App reads only
                the repositories you choose.
              </p>
            </div>
          </li>
          <li>
            <span className="first-step-n">3</span>
            <div>
              <p className="font-medium">Describe your first task</p>
              <p className="muted text-sm">
                Type it or say it. You approve the plan before anything is edited.
              </p>
            </div>
          </li>
        </ol>
        {attention.length ? (
          <AttentionNotice
            count={attention.length}
            first={attention[0]!.label}
            onOpen={() => inbox.open("attention")}
            onDismiss={() => setDismissed(true)}
            hidden={dismissed}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="home">
      <div className="home-hero">
        <h1 id="home-title" className="page-title home-title">
          What do you want to work on?
        </h1>
      </div>
      {attention.length ? (
        <AttentionNotice
          count={attention.length}
          first={attention[0]!.label}
          onOpen={() => inbox.open("attention")}
          onDismiss={() => setDismissed(true)}
          hidden={dismissed}
        />
      ) : null}
      <TaskComposer labelledBy="home-title" autoFocus suggestions={HOME_SUGGESTIONS} />
      {recent.length ? (
        <p className="home-recent">
          <button type="button" className="sd-text-button" onClick={() => inbox.open("recent")}>
            <History size={15} aria-hidden="true" /> Recent tasks{" "}
            <span className="tabular subtle">{recent.length}</span>
          </button>
          <span aria-hidden="true" className="subtle">
            ·
          </span>
          <Link href={ctx.href("tasks")} className="text-sm">
            Task history
          </Link>
        </p>
      ) : null}
    </div>
  );
}

/** One line above the composer when something waits for you; the list itself is in the inbox. */
function AttentionNotice({
  count,
  first,
  onOpen,
  onDismiss,
  hidden,
}: {
  count: number;
  first: string;
  onOpen: () => void;
  onDismiss: () => void;
  hidden: boolean;
}) {
  if (hidden) return null;
  return (
    <div className="attention-notice" role="status">
      <span className="attention-dot" aria-hidden="true" />
      <p className="attention-text">
        <strong className="font-medium">
          {count} {count === 1 ? "item needs" : "items need"} your attention
        </strong>
        <span className="attention-first"> · {first}</span>
      </p>
      <button
        type="button"
        className="af-btn"
        data-variant="secondary"
        data-size="sm"
        onClick={onOpen}
      >
        Open inbox
      </button>
      <button
        type="button"
        className="icon-button attention-dismiss"
        aria-label="Hide this notice"
        onClick={onDismiss}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/* Projects ---------------------------------------------------------------------------------- */

export function Projects({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | Project["status"]>("all");
  const [sort, setSort] = useState<"updated" | "name">("updated");
  const all = ctx.scoped.projects;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter(
        (p) =>
          (status === "all" || p.status === status) &&
          (!q || `${p.name} ${p.slug} ${p.description}`.toLowerCase().includes(q)),
      )
      .sort((a, b) =>
        sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt),
      );
  }, [all, query, status, sort]);
  const paged = usePaged(filtered);

  return (
    <div className="stack">
      <PageHeader
        title="Projects"
        lede="Each project groups repositories, tasks, reviews, tests and deployments."
        entry={entryById(entryId)}
        actions={
          ctx.can("projects.create") ? (
            <Link href={ctx.href("projects/new")} className="af-btn" data-variant="primary">
              <Plus size={16} aria-hidden="true" /> New project
            </Link>
          ) : null
        }
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState
              icon={<FolderKanban size={22} />}
              title="No projects yet"
              actions={
                ctx.can("projects.create") ? (
                  <Link href={ctx.href("projects/new")} className="af-btn" data-variant="primary">
                    Create a project
                  </Link>
                ) : undefined
              }
            >
              Projects appear here once someone creates one.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox
                label="Search projects"
                value={query}
                onChange={setQuery}
                placeholder="Name, identifier or description"
              />
              <FilterSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "all", label: "All statuses" },
                  { value: "active", label: "Active" },
                  { value: "needs-attention", label: "Needs attention" },
                  { value: "archived", label: "Archived" },
                ]}
              />
              <FilterSelect
                label="Sort by"
                value={sort}
                onChange={setSort}
                options={[
                  { value: "updated", label: "Last updated" },
                  { value: "name", label: "Name" },
                ]}
              />
            </Toolbar>
            <ResultCount shown={filtered.length} total={all.length} noun="projects" />
          </PanelBody>
          {filtered.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setQuery("");
                  setStatus("all");
                }}
              />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {paged.rows.map((p) => (
                <ListRow
                  key={p.id}
                  href={ctx.href(`projects/${p.slug}`)}
                  title={p.name}
                  aside={<Status value={p.status} />}
                  meta={
                    <>
                      <span className="af-mono break-anywhere">{p.slug}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ctx.userName(p.ownerId)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.visibility === "private" ? "Private" : "Organization"}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        updated <Time iso={p.updatedAt} now={ctx.data.now} />
                      </span>
                    </>
                  }
                >
                  <span className="clamp-2 muted text-sm">{p.description}</span>
                </ListRow>
              ))}
            </ul>
          )}
          <Pager {...paged} label="Projects" />
        </Panel>
      )}
    </div>
  );
}

export function ProjectNew({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const defaultVisibility =
    (ctx.org ? ctx.data.orgSettings[ctx.org.id]?.["org.defaultProjectVisibility"] : null) ===
    "organization"
      ? "organization"
      : "private";
  const empty: ProjectDraft = {
    name: "",
    slug: "",
    description: "",
    visibility: defaultVisibility,
  };
  const plugins = usePlugins();
  const search = useSearchParams();
  // A brief kept while the person connected GitHub in this workspace comes back exactly as it was.
  const [brief] = useState(() => plugins.slice.brief);
  const prefill = search.get("repo");
  const [draft, setDraft] = useState<ProjectDraft>(
    brief
      ? {
          name: brief.name,
          slug: brief.slug,
          description: brief.description,
          visibility: brief.visibility,
        }
      : empty,
  );
  const [repoChoice, setRepoChoice] = useState<RepositoryChoice | null>(
    brief?.repoChoice ??
      (prefill === "create" || prefill === "connect" || prefill === "none" ? prefill : null),
  );
  const [repo, setRepo] = useState<RepoBrief>(
    brief?.repo ?? {
      ...EMPTY_REPO,
      owner: plugins.slice.owners.find((o) => o.installed && o.canCreate)?.login ?? "",
    },
  );
  const [repoFailure, setRepoFailure] = useState<string | null>(null);
  const [slugTouched, setSlugTouched] = useState(Boolean(brief?.slug));
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const existing = ctx.data.projects.filter((p) => p.orgId === ctx.org?.id).map((p) => p.slug);
  const dirty =
    draft.name !== "" || draft.slug !== "" || draft.description !== "" || repoChoice !== null;
  const errors: ProjectErrors = validateProject(draft, existing);
  const repoErrors: RepoErrors = validateRepoChoice(repoChoice, repo, plugins.slice.owners);
  const errorCount = Object.keys(errors).length + Object.keys(repoErrors).length;
  const show = (f: keyof ProjectDraft) => (submitted ? errors[f] : undefined);

  useEffect(() => {
    // Restored once; from here the form holds it.
    if (brief) plugins.store.saveBrief(plugins.orgId, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!dirty || pending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, pending]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (!ctx.can("projects.create")) {
    return (
      <Alert tone="warning" title="You can't create projects with this role">
        Switch the preview role to Owner, Admin or Member.
      </Alert>
    );
  }

  function update<K extends keyof ProjectDraft>(field: K, value: ProjectDraft[K]) {
    setDraft((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "name" && !slugTouched) next.slug = slugify(String(value));
      return next;
    });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setSubmitted(true);
    if (errorCount > 0) {
      queueMicrotask(() => summaryRef.current?.focus());
      return;
    }
    setRepoFailure(null);
    setPending(true);
    timer.current = setTimeout(() => {
      let attach: Parameters<typeof store.attachRepository>[2] | null = null;
      if (repoChoice === "create") {
        const r = plugins.store.createRepository(plugins.orgId, repo);
        if (!r.ok) {
          setPending(false);
          setRepoFailure(REPO_FAILURES[r.reason]);
          queueMicrotask(() => summaryRef.current?.focus());
          return;
        }
        attach = {
          fullName: r.fullName,
          defaultBranch: "main",
          branches: ["main"],
          connection: r.connection,
        };
      } else if (repoChoice === "connect") {
        const found = plugins.slice.owners
          .flatMap((o) => o.repositories)
          .find((r) => r.fullName === repo.existing);
        if (found)
          attach = {
            fullName: found.fullName,
            defaultBranch: repo.branch,
            branches: found.branches,
            connection: "connected",
          };
      }
      const p = store.createProject(ctx.org!.id, draft);
      if (attach) store.attachRepository(ctx.org!.id, p.id, attach);
      router.push(ctx.href(`projects/${p.slug}${attach ? "?tab=repositories" : ""}`));
    }, 600);
  }

  const REPO_FIELDS: Record<keyof RepoErrors, string> = {
    choice: "field-repo-choice",
    owner: "field-repo-owner",
    name: "field-repo-name",
    public: "field-repo-public",
    existing: "field-repo-search",
    branch: "field-repo-branch",
  };

  return (
    <div className="stack" style={{ maxWidth: "46rem" }}>
      <PageHeader
        title="New project"
        lede="Give it a name and an identifier, and choose how it starts: a new repository, an existing one, or none."
        entry={entryById(entryId)}
      />
      <form onSubmit={onSubmit} noValidate>
        <Panel>
          <PanelHeader title="Project details" description="You can change all of this later." />
          <PanelBody>
            <div className="stack" style={{ gap: "1.25rem" }}>
              {submitted && errorCount > 0 ? (
                <div ref={summaryRef} id="form-errors" tabIndex={-1} className="outline-none">
                  <Alert
                    tone="danger"
                    title={`Fix ${errorCount} ${errorCount === 1 ? "problem" : "problems"} to continue`}
                  >
                    <ul className="error-summary">
                      {(Object.keys(errors) as (keyof ProjectDraft)[]).map((f) => (
                        <li key={f}>
                          <a
                            href={`#field-${f}`}
                            onClick={(ev) => {
                              ev.preventDefault();
                              document.getElementById(`field-${f}`)?.focus();
                            }}
                          >
                            {errors[f]}
                          </a>
                        </li>
                      ))}
                      {(Object.keys(repoErrors) as (keyof RepoErrors)[]).map((f) => (
                        <li key={`repo-${f}`}>
                          <a
                            href={`#${REPO_FIELDS[f]}`}
                            onClick={(ev) => {
                              ev.preventDefault();
                              document.getElementById(REPO_FIELDS[f])?.focus();
                            }}
                          >
                            {repoErrors[f]}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </Alert>
                </div>
              ) : null}
              <TextField
                id="field-name"
                label="Project name"
                hint="Shown across the workspace. 3 to 60 characters."
                value={draft.name}
                error={show("name")}
                required
                maxLength={80}
                autoComplete="off"
                onChange={(e) => update("name", e.target.value)}
              />
              <TextField
                id="field-slug"
                label="Identifier"
                hint="Lowercase letters, numbers and hyphens. Used in links and by the CLI."
                mono
                value={draft.slug}
                error={show("slug")}
                required
                autoComplete="off"
                onChange={(e) => {
                  setSlugTouched(true);
                  update("slug", e.target.value);
                }}
              />
              <TextAreaField
                id="field-description"
                label="Description (optional)"
                hint={`${draft.description.length} of 200 characters.`}
                value={draft.description}
                error={show("description")}
                onChange={(e) => update("description", e.target.value)}
              />
              <SelectField
                id="field-visibility"
                label="Visibility"
                hint="The organization default is set in Settings → General."
                value={draft.visibility}
                onChange={(e) => update("visibility", e.target.value as ProjectDraft["visibility"])}
              >
                <option value="private">Private: only people you add</option>
                <option value="organization">Organization: every member can see it</option>
              </SelectField>
              {repoFailure ? (
                <Alert tone="danger" title="The repository was not created">
                  {repoFailure} The project was not created either; your details are still here.
                </Alert>
              ) : null}
              <RepositoryChooser
                choice={repoChoice}
                repo={repo}
                errors={submitted ? repoErrors : {}}
                onChoice={setRepoChoice}
                onRepo={(patch) => setRepo((r) => ({ ...r, ...patch }))}
                onLeave={() =>
                  plugins.store.saveBrief(plugins.orgId, { ...draft, repoChoice, repo })
                }
                returnPath="projects/new"
              />
            </div>
          </PanelBody>
          <div className="form-actions">
            <span className="sim-tag" style={{ marginRight: "auto" }}>
              Creates a project in this preview only
            </span>
            <Button
              variant="ghost"
              onClick={() => (dirty ? setConfirmLeave(true) : router.push(ctx.href("projects")))}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" pending={pending}>
              {pending ? "Creating…" : "Create project"}
            </Button>
          </div>
        </Panel>
      </form>
      <Dialog
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        titleId="leave-title"
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmLeave(false)}>
              Keep editing
            </Button>
            <Button variant="danger" onClick={() => router.push(ctx.href("projects"))}>
              Discard changes
            </Button>
          </>
        }
      >
        <h2 id="leave-title" className="af-panel-title">
          Discard this project?
        </h2>
        <p className="af-panel-description">
          You have unsaved details. Leaving now throws them away.
        </p>
      </Dialog>
    </div>
  );
}

const PROJECT_TABS = [
  { id: "overview", label: "Overview" },
  { id: "repositories", label: "Repositories" },
  { id: "tasks", label: "Tasks" },
  { id: "changes", label: "Changes" },
  { id: "tests", label: "Tests" },
  { id: "deployments", label: "Deployments" },
] as const;

/**
 * State S5: an archived project can be read and restored, not changed (the API answers a change
 * with 409, reason `archived`, and no retry). Restoring needs room in the plan (state S10).
 */
function ArchivedProject({ projectId }: { projectId: string }) {
  const ctx = useOrgContext();
  const store = useStore();
  const [refused, setRefused] = useState<ProblemCode | null>(null);
  const restorer = ctx.role === "owner" || ctx.role === "admin";
  const view = refused
    ? describeProblem({
        type: "about:blank",
        title: "",
        status: 403,
        code: refused,
        retryable: false,
        correlation_id: "corr_sample_0002",
      })
    : null;
  return (
    <>
      <Alert
        tone="info"
        title="This project is archived"
        actions={
          restorer ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const r = store.restoreProject(projectId, ctx.role);
                setRefused(r.ok ? null : r.code);
              }}
            >
              Restore project
            </Button>
          ) : undefined
        }
      >
        It can be read, not changed: no new tasks, repositories or settings.{" "}
        {restorer
          ? "Restoring it makes it count toward the plan again."
          : "An owner or admin can restore it."}
      </Alert>
      {view ? (
        <ProblemNotice
          view={
            refused === "entitlement.limit_reached"
              ? { ...view, title: "Your plan has no room for another project" }
              : view
          }
          actions={
            refused === "entitlement.limit_reached" ? (
              <Link
                href={`${ctx.href("")}?settings=usage`}
                className="af-btn"
                data-variant="secondary"
                data-size="sm"
              >
                See plan limits
              </Link>
            ) : undefined
          }
        />
      ) : null}
    </>
  );
}

export function ProjectDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const search = useSearchParams();
  const { scoped, data } = ctx;
  const project = scoped.projects.find((p) => p.slug === params.project);
  if (!project) return <NotInOrg kind="Project" back="projects" backLabel="All projects" />;
  const tab = (PROJECT_TABS.find((t) => t.id === search.get("tab"))?.id ??
    "overview") as (typeof PROJECT_TABS)[number]["id"];
  const repos = scoped.repositories.filter((r) => r.projectId === project.id);
  const tasks = scoped.tasks.filter((t) => t.projectId === project.id);
  const changes = scoped.changes.filter((c) => c.projectId === project.id);
  const runs = scoped.testRuns.filter((r) => r.projectId === project.id);
  const deployments = scoped.deployments.filter((d) => d.projectId === project.id);
  const envs = scoped.environments.filter((e) => e.projectId === project.id);
  const others = scoped.projects.filter((p) => p.id !== project.id && p.status !== "archived");

  return (
    <div className="stack">
      <PageHeader
        title={project.name}
        lede={project.description}
        actions={
          <>
            <MenuButton
              label="Switch project"
              menuLabel="Projects"
              className="af-btn"
              items={others.map((p) => ({
                type: "link" as const,
                href: ctx.href(`projects/${p.slug}`),
                label: p.name,
              }))}
            >
              Switch project
            </MenuButton>
            {ctx.can("tasks.create") && project.status !== "archived" ? (
              <Link
                href={ctx.href(`tasks/new?project=${project.slug}`)}
                className="af-btn"
                data-variant="primary"
              >
                <SquarePen size={16} aria-hidden="true" /> New task in this project
              </Link>
            ) : null}
          </>
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={project.status} />
        <span className="af-mono">{project.slug}</span>
        <span>{project.visibility === "private" ? "Private" : "Visible to the organization"}</span>
        <span>owner {ctx.userName(project.ownerId)}</span>
      </div>
      {project.status === "archived" ? <ArchivedProject projectId={project.id} /> : null}
      <QueryTabs
        label="Project sections"
        current={tab}
        tabs={PROJECT_TABS.map((t) => ({
          ...t,
          count:
            t.id === "repositories"
              ? repos.length
              : t.id === "tasks"
                ? tasks.length
                : t.id === "changes"
                  ? changes.length
                  : t.id === "tests"
                    ? runs.length
                    : t.id === "deployments"
                      ? deployments.length
                      : undefined,
        }))}
      />
      {tab === "overview" ? (
        <div className="split">
          <Panel>
            <PanelHeader
              title="Recent tasks"
              description="Work started in this project."
              actions={
                <Link className="text-sm" href={`?tab=tasks`}>
                  All tasks
                </Link>
              }
            />
            {tasks.length ? (
              <ul className="row-list">
                {tasks.slice(0, 4).map((t) => (
                  <TaskRow key={t.id} task={t} />
                ))}
              </ul>
            ) : (
              <PanelBody>
                <p className="muted">No tasks yet. Start one to see progress here.</p>
              </PanelBody>
            )}
          </Panel>
          <div className="stack">
            <Panel>
              <PanelHeader title="Details" />
              <PanelBody>
                <DetailList
                  items={[
                    { term: "Created", value: <Time iso={project.createdAt} now={data.now} /> },
                    { term: "Updated", value: <Time iso={project.updatedAt} now={data.now} /> },
                    {
                      term: "Repositories",
                      value: repos.length
                        ? repos.map((r) => r.fullName).join(", ")
                        : "None connected",
                    },
                    {
                      term: "Environments",
                      value: envs.length ? envs.map((e) => e.tier).join(", ") : "None",
                    },
                  ]}
                />
              </PanelBody>
            </Panel>
            {envs.length ? (
              <Panel>
                <PanelHeader title="Environments" />
                <ul className="row-list">
                  {envs.map((e) => (
                    <ListRow
                      key={e.id}
                      href={ctx.href(`environments/${e.id}`)}
                      title={e.name}
                      aside={<Status value={e.status} />}
                      meta={<span>{e.tier}</span>}
                    />
                  ))}
                </ul>
              </Panel>
            ) : null}
          </div>
        </div>
      ) : null}
      {tab === "repositories" ? (
        <Panel>
          {repos.length ? (
            <ul className="row-list">
              {repos.map((r) => (
                <ListRow
                  key={r.id}
                  href={ctx.href(`repositories/${r.id}`)}
                  title={<span className="af-mono">{r.fullName}</span>}
                  aside={<Status value={r.connection} label={connectionLabel(r.connection)} />}
                  meta={
                    <>
                      <span>{r.language}</span>
                      <span aria-hidden="true">·</span>
                      <span>{r.branches.length} branches</span>
                    </>
                  }
                />
              ))}
            </ul>
          ) : (
            <PanelBody>
              <EmptyState icon={<GitBranch size={22} />} title="No repository connected">
                Create or connect one below to let agents work on code.
              </EmptyState>
            </PanelBody>
          )}
        </Panel>
      ) : null}
      {tab === "repositories" && project.status !== "archived" ? (
        <ProjectRepositoryPanel projectId={project.id} projectSlug={project.slug} />
      ) : null}
      {tab === "tasks" ? (
        <Panel>
          {tasks.length ? (
            <ul className="row-list">
              {tasks.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </ul>
          ) : (
            <PanelBody>
              <p className="muted">No tasks in this project.</p>
            </PanelBody>
          )}
        </Panel>
      ) : null}
      {tab === "changes" ? (
        <Panel>
          {changes.length ? (
            <ul className="row-list">
              {changes.map((c) => (
                <ListRow
                  key={c.id}
                  href={ctx.href(`changes/${c.id}`)}
                  title={
                    <>
                      <span className="af-mono subtle">{c.id.toUpperCase()}</span> {c.title}
                    </>
                  }
                  aside={<Status value={c.status} />}
                  meta={
                    <>
                      <span className="af-mono">{c.branch}</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.files.length} files</span>
                    </>
                  }
                />
              ))}
            </ul>
          ) : (
            <PanelBody>
              <p className="muted">No code changes in this project.</p>
            </PanelBody>
          )}
        </Panel>
      ) : null}
      {tab === "tests" ? (
        <Panel>
          {runs.length ? (
            <ul className="row-list">
              {runs.map((r) => (
                <ListRow
                  key={r.id}
                  href={ctx.href(`tests/${r.id}`)}
                  title={r.label}
                  aside={<Status value={r.status} />}
                  meta={
                    <span>
                      <Time iso={r.startedAt} now={data.now} />
                    </span>
                  }
                />
              ))}
            </ul>
          ) : (
            <PanelBody>
              <p className="muted">No test runs in this project.</p>
            </PanelBody>
          )}
        </Panel>
      ) : null}
      {tab === "deployments" ? (
        <Panel>
          {deployments.length ? (
            <ul className="row-list">
              {deployments.map((d) => (
                <ListRow
                  key={d.id}
                  href={ctx.href(`deployments/${d.id}`)}
                  title={
                    <>
                      <span className="af-mono subtle">{d.id.toUpperCase()}</span> {d.version}
                    </>
                  }
                  aside={<Status value={d.status} />}
                  meta={
                    <>
                      <span>{scoped.environments.find((e) => e.id === d.environmentId)?.tier}</span>
                      <span aria-hidden="true">·</span>
                      <Time iso={d.startedAt} now={data.now} />
                    </>
                  }
                />
              ))}
            </ul>
          ) : (
            <PanelBody>
              <p className="muted">No deployments in this project.</p>
            </PanelBody>
          )}
        </Panel>
      ) : null}
    </div>
  );
}

/* Repositories ------------------------------------------------------------------------------ */

export function connectionLabel(state: string): string {
  return state === "connected"
    ? "Connected"
    : state === "not_connected"
      ? "Disconnected"
      : state === "error"
        ? "Connection error"
        : "Pending approval";
}

export function Repositories({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<"all" | "connected" | "not_connected" | "error" | "pending">(
    "all",
  );
  const all = ctx.scoped.repositories;
  const filtered = all.filter(
    (r) =>
      (state === "all" || r.connection === state) &&
      (!query || r.fullName.includes(query.toLowerCase())),
  );
  return (
    <div className="stack">
      <PageHeader
        title="Repositories"
        lede="Repositories the organization's GitHub App can reach, and their connection state."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<GitBranch size={22} />} title="No repositories yet">
              Repositories appear once a project connects one through the GitHub App.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox
                label="Search repositories"
                value={query}
                onChange={setQuery}
                placeholder="owner/name"
              />
              <FilterSelect
                label="Connection"
                value={state}
                onChange={setState}
                options={[
                  { value: "all", label: "All" },
                  { value: "connected", label: "Connected" },
                  { value: "not_connected", label: "Disconnected" },
                  { value: "error", label: "Connection error" },
                  { value: "pending", label: "Pending approval" },
                ]}
              />
            </Toolbar>
            <ResultCount shown={filtered.length} total={all.length} noun="repositories" />
          </PanelBody>
          {filtered.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setQuery("");
                  setState("all");
                }}
              />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {filtered.map((r) => (
                <ListRow
                  key={r.id}
                  href={ctx.href(`repositories/${r.id}`)}
                  title={<span className="af-mono break-anywhere">{r.fullName}</span>}
                  aside={<Status value={r.connection} label={connectionLabel(r.connection)} />}
                  meta={
                    <>
                      <span className="break-anywhere">
                        {ctx.scoped.projects.find((p) => p.id === r.projectId)?.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{r.language}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        default <span className="af-mono">{r.defaultBranch}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        synced{" "}
                        {r.lastSyncAt ? <Time iso={r.lastSyncAt} now={ctx.data.now} /> : "never"}
                      </span>
                    </>
                  }
                >
                  {r.connection !== "connected" ? (
                    <span className="text-sm muted">{r.connectionDetail}</span>
                  ) : null}
                </ListRow>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}

export function RepositoryDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const search = useSearchParams();
  const router = useRouter();
  const repo = ctx.scoped.repositories.find((r) => r.id === params.repo);
  const confirm = useState(false);
  if (!repo) return <NotInOrg kind="Repository" back="repositories" backLabel="All repositories" />;
  const branchName = search.get("branch") ?? repo.defaultBranch;
  const branch = repo.branches.find((b) => b.name === branchName) ?? repo.branches[0];
  const tasks = ctx.scoped.tasks.filter(
    (t) =>
      t.repoId === repo.id &&
      (!branch || t.branch === branch.name || branch.name === repo.defaultBranch),
  );
  const changes = ctx.scoped.changes.filter((c) => c.repoId === repo.id);
  const manage = ctx.can("repos.manage");
  const [open, setOpen] = confirm;

  return (
    <div className="stack">
      <PageHeader
        title={<span className="af-mono">{repo.fullName}</span>}
        lede={`${repo.language} · ${ctx.scoped.projects.find((p) => p.id === repo.projectId)?.name ?? ""}`}
        actions={
          manage ? (
            repo.connection === "connected" ? (
              <>
                {ctx.can("tasks.create") ? (
                  <Link
                    href={ctx.href(`repositories/${repo.id}/issues/new`)}
                    className="af-btn"
                    data-variant="secondary"
                  >
                    New issue
                  </Link>
                ) : null}
                <Button variant="secondary" onClick={() => setOpen(true)}>
                  <Unlink size={16} aria-hidden="true" /> Disconnect
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                onClick={() => store.setRepoConnection(repo.id, "connected")}
              >
                <Link2 size={16} aria-hidden="true" />{" "}
                {repo.connection === "error" ? "Reconnect" : "Connect"}
              </Button>
            )
          ) : null
        }
      />
      <Alert
        tone={
          repo.connection === "connected"
            ? "success"
            : repo.connection === "error"
              ? "danger"
              : "info"
        }
        title={connectionLabel(repo.connection)}
      >
        {repo.connectionDetail}{" "}
        {!manage ? "Only owners and admins can change the connection." : null}
      </Alert>
      <div className="split">
        <Panel>
          <PanelHeader
            title="Branches"
            description="Choose a branch to see its tasks and start new work on it."
          />
          <PanelBody>
            {repo.branches.length === 0 ? (
              <p className="muted">No branches yet: the repository has not synced.</p>
            ) : (
              <div className="stack" style={{ gap: "1rem" }}>
                <SelectField
                  id="branch"
                  label="Branch"
                  value={branch?.name ?? ""}
                  onChange={(e) =>
                    router.replace(`?branch=${encodeURIComponent(e.target.value)}`, {
                      scroll: false,
                    })
                  }
                >
                  {repo.branches.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                      {b.protected ? " (protected)" : ""}
                    </option>
                  ))}
                </SelectField>
                {branch ? (
                  <DetailList
                    items={[
                      {
                        term: "Head",
                        value: <span className="af-mono">{branch.headSha.slice(0, 7)}</span>,
                      },
                      {
                        term: "Compared with default",
                        value: `${branch.ahead} ahead, ${branch.behind} behind`,
                      },
                      {
                        term: "Protection",
                        value: branch.protected
                          ? "Protected: changes need a reviewed pull request"
                          : "Not protected",
                      },
                      {
                        term: "Updated",
                        value: <Time iso={branch.updatedAt} now={ctx.data.now} />,
                      },
                    ]}
                  />
                ) : null}
                {ctx.can("tasks.create") && repo.connection === "connected" && branch ? (
                  <Link
                    className="af-btn"
                    data-variant="primary"
                    href={ctx.href(
                      `tasks/new?project=${ctx.scoped.projects.find((p) => p.id === repo.projectId)?.slug ?? ""}&repo=${repo.id}&branch=${encodeURIComponent(branch.name)}`,
                    )}
                  >
                    <SquarePen size={16} aria-hidden="true" /> Start a task on {branch.name}
                  </Link>
                ) : null}
              </div>
            )}
          </PanelBody>
        </Panel>
        <div className="stack">
          <Panel>
            <PanelHeader title="Tasks on this repository" />
            {tasks.length ? (
              <ul className="row-list">
                {tasks.map((t) => (
                  <TaskRow key={t.id} task={t} />
                ))}
              </ul>
            ) : (
              <PanelBody>
                <p className="muted">No tasks on this branch.</p>
              </PanelBody>
            )}
          </Panel>
          <Panel>
            <PanelHeader title="Code changes" />
            {changes.length ? (
              <ul className="row-list">
                {changes.map((c) => (
                  <ListRow
                    key={c.id}
                    href={ctx.href(`changes/${c.id}`)}
                    title={c.title}
                    aside={<Status value={c.status} />}
                    meta={<span className="af-mono">{c.branch}</span>}
                  />
                ))}
              </ul>
            ) : (
              <PanelBody>
                <p className="muted">No changes from this repository.</p>
              </PanelBody>
            )}
          </Panel>
        </div>
      </div>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Disconnect ${repo.fullName}?`}
        confirmLabel="Disconnect (simulated)"
        danger
        onConfirm={() => store.setRepoConnection(repo.id, "not_connected")}
      >
        <p>
          Agents lose access to this repository. Running tasks on it would stop at their next step.
          Nothing in the repository itself changes.
        </p>
        <p className="text-sm muted">Preview: this only changes the sample data in this tab.</p>
      </ConfirmDialog>
    </div>
  );
}

/* Activity ---------------------------------------------------------------------------------- */

export function ActivityScreen({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [kind, setKind] = useState<(typeof ACTIVITY_KINDS)[number]["value"]>("all");
  const [project, setProject] = useState("all");
  const [query, setQuery] = useState("");
  const all = ctx.scoped.activity;
  const filtered = all.filter(
    (a) =>
      (kind === "all" || a.kind === kind) &&
      (project === "all" || a.projectId === project) &&
      (!query || `${a.actor} ${a.summary}`.toLowerCase().includes(query.toLowerCase())),
  );
  return (
    <div className="stack">
      <PageHeader
        title="Recent activity"
        lede="What happened in this organization. Each item opens its source."
        entry={entryById(entryId)}
      />
      <Panel>
        <PanelBody>
          <Toolbar>
            <SearchBox
              label="Search activity"
              value={query}
              onChange={setQuery}
              placeholder="Person or event"
            />
            <FilterSelect label="Type" value={kind} onChange={setKind} options={ACTIVITY_KINDS} />
            <FilterSelect
              label="Project"
              value={project}
              onChange={setProject}
              options={[
                { value: "all", label: "All projects" },
                ...ctx.scoped.projects.map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          </Toolbar>
          <ResultCount shown={filtered.length} total={all.length} noun="events" />
        </PanelBody>
        {all.length === 0 ? (
          <PanelBody>
            <p className="muted">
              No activity yet. Creating a project or starting a task shows up here.
            </p>
          </PanelBody>
        ) : filtered.length === 0 ? (
          <PanelBody>
            <NoResults
              onClear={() => {
                setKind("all");
                setProject("all");
                setQuery("");
              }}
            />
          </PanelBody>
        ) : (
          <ActivityList items={filtered} />
        )}
      </Panel>
    </div>
  );
}
