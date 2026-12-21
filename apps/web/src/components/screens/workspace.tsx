"use client";

import { ArrowRight, FolderKanban, GitBranch, Link2, Play, Plus, SquarePen, Unlink } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Dialog, EmptyState, Panel, PanelBody, PanelHeader, SelectField, TextAreaField, TextField } from "@agentforge/ui/react";
import { slugify, validateProject, type ProjectDraft, type ProjectErrors } from "@/lib/project-form";
import { useOrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type { ActivityItem, Project } from "@/preview/types";
import { MenuButton } from "@/components/workspace/Menu";
import { ConfirmDialog, DetailList, FilterSelect, NoResults, NotInOrg, PageHeader, QueryTabs, ResultCount, SearchBox, Status, Time, Toolbar } from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { ListRow, Pager, TASK_ACTIVE, TaskRow, plural, usePaged } from "./shared";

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
                    <span className="break-anywhere">{ctx.scoped.projects.find((p) => p.id === a.projectId)?.name}</span>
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

export function Home({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const { scoped, data } = ctx;
  const [kind, setKind] = useState<(typeof ACTIVITY_KINDS)[number]["value"]>("all");
  const first = data.profile.displayName || data.profile.name.split(" ")[0];
  const myTasks = [...scoped.tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const resume = myTasks.find((t) => t.createdBy === data.currentUserId || t.createdInPreview) ?? myTasks[0];
  const projects = [...scoped.projects].filter((p) => p.status !== "archived").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  const active = myTasks.filter((t) => TASK_ACTIVE.has(t.status));
  const approvals = [
    ...scoped.reviews.filter((r) => r.status === "awaiting").map((r) => ({ id: r.id, label: `Review ${r.changeId.toUpperCase()}: ${scoped.changes.find((c) => c.id === r.changeId)?.title ?? ""}`, href: `reviews/${r.id}`, tone: "warning" as const, tag: "Review" })),
    ...scoped.tasks.filter((t) => t.status === "awaiting_approval").map((t) => ({ id: t.id, label: `${t.id.toUpperCase()} plan: ${t.title}`, href: `tasks/${t.id}`, tone: "warning" as const, tag: "Plan approval" })),
  ];
  const attention = [
    ...scoped.tasks.filter((t) => t.status === "failed" || t.status === "needs_attention").map((t) => ({ id: t.id, label: `${t.id.toUpperCase()} ${t.status === "failed" ? "failed" : "needs attention"}: ${t.title}`, href: `tasks/${t.id}`, tag: "Task" })),
    ...(ctx.can("findings.view") ? scoped.findings.filter((f) => (f.severity === "critical" || f.severity === "high") && (f.status === "open" || f.status === "triaged")).map((f) => ({ id: f.id, label: `${f.severity === "critical" ? "Critical" : "High"} finding: ${f.title}`, href: `findings/${f.id}`, tag: "Security" })) : []),
    ...scoped.repositories.filter((r) => r.connection === "error").map((r) => ({ id: r.id, label: `${r.fullName}: ${r.connectionDetail}`, href: `repositories/${r.id}`, tag: "Repository" })),
  ];
  const myInvites = data.invitations.filter((i) => i.email === data.profile.email && i.status === "pending");
  const orgInvites = scoped.invitations.filter((i) => i.status === "pending");
  const activity = scoped.activity.filter((a) => kind === "all" || a.kind === kind);

  if (scoped.projects.length === 0) {
    return (
      <div className="stack">
        <PageHeader title={`Welcome to ${ctx.org?.name}`} lede="Nothing here yet. Start with a project; everything else hangs off it." entry={entryById(entryId)} />
        <Panel>
          <PanelBody>
            <EmptyState
              icon={<FolderKanban size={22} />}
              title="Create your first project"
              actions={
                ctx.can("projects.create") ? (
                  <Link href={ctx.href("projects/new")} className="af-btn" data-variant="primary">
                    <Plus size={16} aria-hidden="true" /> New project
                  </Link>
                ) : undefined
              }
            >
              A project groups repositories, tasks, reviews and deployments. After it exists you can connect a repository and start your first task.
            </EmptyState>
            <ol className="steps-list">
              <li><strong>Create a project.</strong> Give it a name and an identifier.</li>
              <li><strong>Connect a repository.</strong> The GitHub App reads only the repositories you choose.</li>
              <li><strong>Start a task.</strong> Describe the change; you approve the plan before anything is edited.</li>
            </ol>
          </PanelBody>
        </Panel>
        {myInvites.length > 0 ? <InvitationsPanel invites={myInvites} /> : null}
      </div>
    );
  }

  return (
    <div className="stack">
      <PageHeader
        title={`Welcome back, ${first}`}
        lede={`What you were working on in ${ctx.org?.name}, and what needs you.`}
        entry={entryById(entryId)}
        actions={
          <>
            {ctx.can("projects.create") ? (
              <Link href={ctx.href("projects/new")} className="af-btn" data-variant="secondary">
                <Plus size={16} aria-hidden="true" /> New project
              </Link>
            ) : null}
            {ctx.can("tasks.create") ? (
              <Link href={ctx.href("tasks/new")} className="af-btn" data-variant="primary">
                <SquarePen size={16} aria-hidden="true" /> New task
              </Link>
            ) : null}
          </>
        }
      />
      <div className="home-grid">
        <div className="stack home-lead">
          {resume ? (
            <Panel className="resume-panel">
              <PanelHeader title="Resume work" description="Your most recent task." headingLevel={2} />
              <PanelBody>
                <div className="resume">
                  <div className="min-w-0">
                    <p className="resume-title break-anywhere">
                      <span className="af-mono subtle">{resume.id.toUpperCase()}</span> {resume.title}
                    </p>
                    <div className="meta-line">
                      <Status value={resume.status} />
                      <span className="break-anywhere">{scoped.projects.find((p) => p.id === resume.projectId)?.name}</span>
                      {resume.branch ? <span className="af-mono">{resume.branch}</span> : null}
                      <span>
                        updated <Time iso={resume.updatedAt} now={data.now} />
                      </span>
                    </div>
                    <ol className="mini-steps" aria-label="Progress">
                      {resume.steps.map((s, i) => (
                        <li key={i} data-status={s.status}>
                          {s.label}
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div className="resume-actions">
                    <Link href={ctx.href(`tasks/${resume.id}`)} className="af-btn" data-variant="primary">
                      <Play size={16} aria-hidden="true" /> Open task
                    </Link>
                    {resume.changeId ? (
                      <Link href={ctx.href(`changes/${resume.changeId}`)} className="af-btn" data-variant="secondary">
                        View changes
                      </Link>
                    ) : null}
                  </div>
                </div>
              </PanelBody>
            </Panel>
          ) : null}
        </div>
        <div className="stack home-side">
          <Panel>
            <PanelHeader title="Needs your decision" description={approvals.length ? `${approvals.length} waiting` : "Nothing waiting"} />
            {approvals.length ? (
              <ul className="row-list">
                {approvals.map((a) => (
                  <ListRow key={a.id} href={ctx.href(a.href)} title={a.label} meta={<Badge tone="warning">{a.tag}</Badge>} />
                ))}
              </ul>
            ) : (
              <PanelBody>
                <p className="muted">No reviews or plans are waiting for you.</p>
              </PanelBody>
            )}
          </Panel>
          {attention.length ? (
            <Panel>
              <PanelHeader title="Needs attention" description="Failures and problems to look at." />
              <ul className="row-list">
                {attention.map((a) => (
                  <ListRow key={a.id} href={ctx.href(a.href)} title={a.label} meta={<Badge tone="danger">{a.tag}</Badge>} />
                ))}
              </ul>
            </Panel>
          ) : null}
          <Panel>
            <PanelHeader title="Active tasks" description={active.length ? `${active.length} in progress` : "None running"} />
            {active.length ? (
              <ul className="row-list">
                {active.map((t) => (
                  <TaskRow key={t.id} task={t} />
                ))}
              </ul>
            ) : (
              <PanelBody>
                <p className="muted">No task is running. Start one from a project.</p>
              </PanelBody>
            )}
          </Panel>
          {myInvites.length ? <InvitationsPanel invites={myInvites} /> : null}
          {orgInvites.length && ctx.can("invitations.manage") ? (
            <Panel>
              <PanelHeader title="Pending invitations" description={`${orgInvites.length} people have not joined yet.`} />
              <div className="panel-foot">
                <Link href={ctx.href("invitations")} className="text-sm">
                  Manage invitations
                </Link>
              </div>
            </Panel>
          ) : null}
        </div>
        <div className="stack home-main">
          <Panel>
            <PanelHeader
              title="Recent projects"
              description="Most recently updated first."
              actions={
                <Link href={ctx.href("projects")} className="text-sm">
                  All projects
                </Link>
              }
            />
            <ul className="row-list">
              {projects.map((p) => (
                <ListRow
                  key={p.id}
                  href={ctx.href(`projects/${p.slug}`)}
                  title={p.name}
                  aside={p.status === "needs-attention" ? <Status value={p.status} /> : undefined}
                  meta={
                    <>
                      <span>{plural(scoped.repositories.filter((r) => r.projectId === p.id).length, "repository", "repositories")}</span>
                      <span aria-hidden="true">·</span>
                      <span>{plural(scoped.tasks.filter((t) => t.projectId === p.id).length, "task")}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        updated <Time iso={p.updatedAt} now={data.now} />
                      </span>
                    </>
                  }
                />
              ))}
            </ul>
          </Panel>

          <Panel>
            <PanelHeader
              title="Recent activity"
              description="Each item opens its source."
              actions={
                <div className="flex items-end gap-3">
                  <FilterSelect label="Show" value={kind} options={ACTIVITY_KINDS} onChange={setKind} />
                </div>
              }
            />
            {activity.length === 0 ? (
              <PanelBody>
                <p className="muted">No {ACTIVITY_KINDS.find((k) => k.value === kind)?.label.toLowerCase()} yet.</p>
              </PanelBody>
            ) : (
              <ActivityList items={activity} limit={6} />
            )}
            <div className="panel-foot">
              <Link href={ctx.href("activity")} className="text-sm">
                All activity
              </Link>
            </div>
          </Panel>
        </div>

      </div>
    </div>
  );
}

function InvitationsPanel({ invites }: { invites: readonly { id: string; orgId: string; token?: string; role: string }[] }) {
  const ctx = useOrgContext();
  return (
    <Panel>
      <PanelHeader title="Invitations for you" description="Organizations that invited you." />
      <ul className="row-list">
        {invites.map((i) => {
          const org = ctx.data.organizations.find((o) => o.id === i.orgId);
          return <ListRow key={i.id} href={`/auth/invitation/${i.token ?? ""}`} title={`Join ${org?.name ?? "an organization"}`} meta={<span>as {i.role}</span>} />;
        })}
      </ul>
    </Panel>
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
      .filter((p) => (status === "all" || p.status === status) && (!q || `${p.name} ${p.slug} ${p.description}`.toLowerCase().includes(q)))
      .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt)));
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
            <EmptyState icon={<FolderKanban size={22} />} title="No projects yet" actions={ctx.can("projects.create") ? <Link href={ctx.href("projects/new")} className="af-btn" data-variant="primary">Create a project</Link> : undefined}>
              Projects appear here once someone creates one.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox label="Search projects" value={query} onChange={setQuery} placeholder="Name, identifier or description" />
              <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "all", label: "All statuses" }, { value: "active", label: "Active" }, { value: "needs-attention", label: "Needs attention" }, { value: "archived", label: "Archived" }]} />
              <FilterSelect label="Sort by" value={sort} onChange={setSort} options={[{ value: "updated", label: "Last updated" }, { value: "name", label: "Name" }]} />
            </Toolbar>
            <ResultCount shown={filtered.length} total={all.length} noun="projects" />
          </PanelBody>
          {filtered.length === 0 ? (
            <PanelBody>
              <NoResults onClear={() => { setQuery(""); setStatus("all"); }} />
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
  const defaultVisibility = (ctx.org ? ctx.data.orgSettings[ctx.org.id]?.["org.defaultProjectVisibility"] : null) === "organization" ? "organization" : "private";
  const empty: ProjectDraft = { name: "", slug: "", description: "", visibility: defaultVisibility };
  const [draft, setDraft] = useState<ProjectDraft>(empty);
  const [slugTouched, setSlugTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const existing = ctx.data.projects.filter((p) => p.orgId === ctx.org?.id).map((p) => p.slug);
  const dirty = draft.name !== "" || draft.slug !== "" || draft.description !== "";
  const errors: ProjectErrors = validateProject(draft, existing);
  const errorCount = Object.keys(errors).length;
  const show = (f: keyof ProjectDraft) => (submitted ? errors[f] : undefined);

  useEffect(() => {
    if (!dirty || pending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, pending]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  if (!ctx.can("projects.create")) {
    return <Alert tone="warning" title="You can't create projects with this role">Switch the preview role to Owner, Admin or Member.</Alert>;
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
    setPending(true);
    timer.current = setTimeout(() => {
      const p = store.createProject(ctx.org!.id, draft);
      router.push(ctx.href(`projects/${p.slug}`));
    }, 600);
  }

  return (
    <div className="stack" style={{ maxWidth: "46rem" }}>
      <PageHeader title="New project" lede="Give it a name and an identifier. You can connect a repository next." entry={entryById(entryId)} />
      <form onSubmit={onSubmit} noValidate>
        <Panel>
          <PanelHeader title="Project details" description="You can change all of this later." />
          <PanelBody>
            <div className="stack" style={{ gap: "1.25rem" }}>
              {submitted && errorCount > 0 ? (
                <div ref={summaryRef} id="form-errors" tabIndex={-1} className="outline-none">
                  <Alert tone="danger" title={`Fix ${errorCount} ${errorCount === 1 ? "problem" : "problems"} to continue`}>
                    <ul className="error-summary">
                      {(Object.keys(errors) as (keyof ProjectDraft)[]).map((f) => (
                        <li key={f}>
                          <a href={`#field-${f}`} onClick={(ev) => { ev.preventDefault(); document.getElementById(`field-${f}`)?.focus(); }}>
                            {errors[f]}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </Alert>
                </div>
              ) : null}
              <TextField id="field-name" label="Project name" hint="Shown across the workspace. 3 to 60 characters." value={draft.name} error={show("name")} required maxLength={80} autoComplete="off" onChange={(e) => update("name", e.target.value)} />
              <TextField id="field-slug" label="Identifier" hint="Lowercase letters, numbers and hyphens. Used in links and by the CLI." mono value={draft.slug} error={show("slug")} required autoComplete="off" onChange={(e) => { setSlugTouched(true); update("slug", e.target.value); }} />
              <TextAreaField id="field-description" label="Description (optional)" hint={`${draft.description.length} of 200 characters.`} value={draft.description} error={show("description")} onChange={(e) => update("description", e.target.value)} />
              <SelectField id="field-visibility" label="Visibility" hint="The organization default is set in Settings → General." value={draft.visibility} onChange={(e) => update("visibility", e.target.value as ProjectDraft["visibility"])}>
                <option value="private">Private: only people you add</option>
                <option value="organization">Organization: every member can see it</option>
              </SelectField>
            </div>
          </PanelBody>
          <div className="form-actions">
            <span className="sim-tag" style={{ marginRight: "auto" }}>Creates a project in this preview only</span>
            <Button variant="ghost" onClick={() => (dirty ? setConfirmLeave(true) : router.push(ctx.href("projects")))}>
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
            <Button variant="secondary" onClick={() => setConfirmLeave(false)}>Keep editing</Button>
            <Button variant="danger" onClick={() => router.push(ctx.href("projects"))}>Discard changes</Button>
          </>
        }
      >
        <h2 id="leave-title" className="af-panel-title">Discard this project?</h2>
        <p className="af-panel-description">You have unsaved details. Leaving now throws them away.</p>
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

export function ProjectDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const search = useSearchParams();
  const { scoped, data } = ctx;
  const project = scoped.projects.find((p) => p.slug === params.project);
  if (!project) return <NotInOrg kind="Project" back="projects" backLabel="All projects" />;
  const tab = (PROJECT_TABS.find((t) => t.id === search.get("tab"))?.id ?? "overview") as (typeof PROJECT_TABS)[number]["id"];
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
            <MenuButton label="Switch project" menuLabel="Projects" className="af-btn" items={others.map((p) => ({ type: "link" as const, href: ctx.href(`projects/${p.slug}`), label: p.name }))}>
              Switch project
            </MenuButton>
            {ctx.can("tasks.create") ? (
              <Link href={ctx.href(`tasks/new?project=${project.slug}`)} className="af-btn" data-variant="primary">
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
      <QueryTabs
        label="Project sections"
        current={tab}
        tabs={PROJECT_TABS.map((t) => ({ ...t, count: t.id === "repositories" ? repos.length : t.id === "tasks" ? tasks.length : t.id === "changes" ? changes.length : t.id === "tests" ? runs.length : t.id === "deployments" ? deployments.length : undefined }))}
      />
      {tab === "overview" ? (
        <div className="split">
          <Panel>
            <PanelHeader title="Recent tasks" description="Work started in this project." actions={<Link className="text-sm" href={`?tab=tasks`}>All tasks</Link>} />
            {tasks.length ? (
              <ul className="row-list">{tasks.slice(0, 4).map((t) => <TaskRow key={t.id} task={t} />)}</ul>
            ) : (
              <PanelBody><p className="muted">No tasks yet. Start one to see progress here.</p></PanelBody>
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
                    { term: "Repositories", value: repos.length ? repos.map((r) => r.fullName).join(", ") : "None connected" },
                    { term: "Environments", value: envs.length ? envs.map((e) => e.tier).join(", ") : "None" },
                  ]}
                />
              </PanelBody>
            </Panel>
            {envs.length ? (
              <Panel>
                <PanelHeader title="Environments" />
                <ul className="row-list">
                  {envs.map((e) => (
                    <ListRow key={e.id} href={ctx.href(`environments/${e.id}`)} title={e.name} aside={<Status value={e.status} />} meta={<span>{e.tier}</span>} />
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
                <ListRow key={r.id} href={ctx.href(`repositories/${r.id}`)} title={<span className="af-mono">{r.fullName}</span>} aside={<Status value={r.connection} label={connectionLabel(r.connection)} />} meta={<><span>{r.language}</span><span aria-hidden="true">·</span><span>{r.branches.length} branches</span></>} />
              ))}
            </ul>
          ) : (
            <PanelBody><EmptyState icon={<GitBranch size={22} />} title="No repository connected">Connect one from Repositories to let agents work on it.</EmptyState></PanelBody>
          )}
        </Panel>
      ) : null}
      {tab === "tasks" ? (
        <Panel>{tasks.length ? <ul className="row-list">{tasks.map((t) => <TaskRow key={t.id} task={t} />)}</ul> : <PanelBody><p className="muted">No tasks in this project.</p></PanelBody>}</Panel>
      ) : null}
      {tab === "changes" ? (
        <Panel>
          {changes.length ? (
            <ul className="row-list">
              {changes.map((c) => (
                <ListRow key={c.id} href={ctx.href(`changes/${c.id}`)} title={<><span className="af-mono subtle">{c.id.toUpperCase()}</span> {c.title}</>} aside={<Status value={c.status} />} meta={<><span className="af-mono">{c.branch}</span><span aria-hidden="true">·</span><span>{c.files.length} files</span></>} />
              ))}
            </ul>
          ) : (
            <PanelBody><p className="muted">No code changes in this project.</p></PanelBody>
          )}
        </Panel>
      ) : null}
      {tab === "tests" ? (
        <Panel>
          {runs.length ? (
            <ul className="row-list">
              {runs.map((r) => (
                <ListRow key={r.id} href={ctx.href(`tests/${r.id}`)} title={r.label} aside={<Status value={r.status} />} meta={<span><Time iso={r.startedAt} now={data.now} /></span>} />
              ))}
            </ul>
          ) : (
            <PanelBody><p className="muted">No test runs in this project.</p></PanelBody>
          )}
        </Panel>
      ) : null}
      {tab === "deployments" ? (
        <Panel>
          {deployments.length ? (
            <ul className="row-list">
              {deployments.map((d) => (
                <ListRow key={d.id} href={ctx.href(`deployments/${d.id}`)} title={<><span className="af-mono subtle">{d.id.toUpperCase()}</span> {d.version}</>} aside={<Status value={d.status} />} meta={<><span>{scoped.environments.find((e) => e.id === d.environmentId)?.tier}</span><span aria-hidden="true">·</span><Time iso={d.startedAt} now={data.now} /></>} />
              ))}
            </ul>
          ) : (
            <PanelBody><p className="muted">No deployments in this project.</p></PanelBody>
          )}
        </Panel>
      ) : null}
    </div>
  );
}

/* Repositories ------------------------------------------------------------------------------ */

export function connectionLabel(state: string): string {
  return state === "connected" ? "Connected" : state === "not_connected" ? "Disconnected" : state === "error" ? "Connection error" : "Pending approval";
}

export function Repositories({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<"all" | "connected" | "not_connected" | "error" | "pending">("all");
  const all = ctx.scoped.repositories;
  const filtered = all.filter((r) => (state === "all" || r.connection === state) && (!query || r.fullName.includes(query.toLowerCase())));
  return (
    <div className="stack">
      <PageHeader title="Repositories" lede="Repositories the organization's GitHub App can reach, and their connection state." entry={entryById(entryId)} />
      {all.length === 0 ? (
        <Panel><PanelBody><EmptyState icon={<GitBranch size={22} />} title="No repositories yet">Repositories appear once a project connects one through the GitHub App.</EmptyState></PanelBody></Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox label="Search repositories" value={query} onChange={setQuery} placeholder="owner/name" />
              <FilterSelect label="Connection" value={state} onChange={setState} options={[{ value: "all", label: "All" }, { value: "connected", label: "Connected" }, { value: "not_connected", label: "Disconnected" }, { value: "error", label: "Connection error" }, { value: "pending", label: "Pending approval" }]} />
            </Toolbar>
            <ResultCount shown={filtered.length} total={all.length} noun="repositories" />
          </PanelBody>
          {filtered.length === 0 ? (
            <PanelBody><NoResults onClear={() => { setQuery(""); setState("all"); }} /></PanelBody>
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
                      <span className="break-anywhere">{ctx.scoped.projects.find((p) => p.id === r.projectId)?.name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{r.language}</span>
                      <span aria-hidden="true">·</span>
                      <span>default <span className="af-mono">{r.defaultBranch}</span></span>
                      <span aria-hidden="true">·</span>
                      <span>synced {r.lastSyncAt ? <Time iso={r.lastSyncAt} now={ctx.data.now} /> : "never"}</span>
                    </>
                  }
                >
                  {r.connection !== "connected" ? <span className="text-sm muted">{r.connectionDetail}</span> : null}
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
  const tasks = ctx.scoped.tasks.filter((t) => t.repoId === repo.id && (!branch || t.branch === branch.name || branch.name === repo.defaultBranch));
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
              <Button variant="secondary" onClick={() => setOpen(true)}>
                <Unlink size={16} aria-hidden="true" /> Disconnect
              </Button>
            ) : (
              <Button variant="primary" onClick={() => store.setRepoConnection(repo.id, "connected")}>
                <Link2 size={16} aria-hidden="true" /> {repo.connection === "error" ? "Reconnect" : "Connect"}
              </Button>
            )
          ) : null
        }
      />
      <Alert tone={repo.connection === "connected" ? "success" : repo.connection === "error" ? "danger" : "info"} title={connectionLabel(repo.connection)}>
        {repo.connectionDetail} {!manage ? "Only owners and admins can change the connection." : null}
      </Alert>
      <div className="split">
        <Panel>
          <PanelHeader title="Branches" description="Choose a branch to see its tasks and start new work on it." />
          <PanelBody>
            {repo.branches.length === 0 ? (
              <p className="muted">No branches yet: the repository has not synced.</p>
            ) : (
              <div className="stack" style={{ gap: "1rem" }}>
                <SelectField
                  id="branch"
                  label="Branch"
                  value={branch?.name ?? ""}
                  onChange={(e) => router.replace(`?branch=${encodeURIComponent(e.target.value)}`, { scroll: false })}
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
                      { term: "Head", value: <span className="af-mono">{branch.headSha.slice(0, 7)}</span> },
                      { term: "Compared with default", value: `${branch.ahead} ahead, ${branch.behind} behind` },
                      { term: "Protection", value: branch.protected ? "Protected: changes need a reviewed pull request" : "Not protected" },
                      { term: "Updated", value: <Time iso={branch.updatedAt} now={ctx.data.now} /> },
                    ]}
                  />
                ) : null}
                {ctx.can("tasks.create") && repo.connection === "connected" && branch ? (
                  <Link className="af-btn" data-variant="primary" href={ctx.href(`tasks/new?project=${ctx.scoped.projects.find((p) => p.id === repo.projectId)?.slug ?? ""}&repo=${repo.id}&branch=${encodeURIComponent(branch.name)}`)}>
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
            {tasks.length ? <ul className="row-list">{tasks.map((t) => <TaskRow key={t.id} task={t} />)}</ul> : <PanelBody><p className="muted">No tasks on this branch.</p></PanelBody>}
          </Panel>
          <Panel>
            <PanelHeader title="Code changes" />
            {changes.length ? (
              <ul className="row-list">{changes.map((c) => <ListRow key={c.id} href={ctx.href(`changes/${c.id}`)} title={c.title} aside={<Status value={c.status} />} meta={<span className="af-mono">{c.branch}</span>} />)}</ul>
            ) : (
              <PanelBody><p className="muted">No changes from this repository.</p></PanelBody>
            )}
          </Panel>
        </div>
      </div>
      <ConfirmDialog open={open} onClose={() => setOpen(false)} title={`Disconnect ${repo.fullName}?`} confirmLabel="Disconnect (simulated)" danger onConfirm={() => store.setRepoConnection(repo.id, "not_connected")}>
        <p>Agents lose access to this repository. Running tasks on it would stop at their next step. Nothing in the repository itself changes.</p>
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
  const filtered = all.filter((a) => (kind === "all" || a.kind === kind) && (project === "all" || a.projectId === project) && (!query || `${a.actor} ${a.summary}`.toLowerCase().includes(query.toLowerCase())));
  return (
    <div className="stack">
      <PageHeader title="Recent activity" lede="What happened in this organization. Each item opens its source." entry={entryById(entryId)} />
      <Panel>
        <PanelBody>
          <Toolbar>
            <SearchBox label="Search activity" value={query} onChange={setQuery} placeholder="Person or event" />
            <FilterSelect label="Type" value={kind} onChange={setKind} options={ACTIVITY_KINDS} />
            <FilterSelect label="Project" value={project} onChange={setProject} options={[{ value: "all", label: "All projects" }, ...ctx.scoped.projects.map((p) => ({ value: p.id, label: p.name }))]} />
          </Toolbar>
          <ResultCount shown={filtered.length} total={all.length} noun="events" />
        </PanelBody>
        {all.length === 0 ? (
          <PanelBody><p className="muted">No activity yet. Creating a project or starting a task shows up here.</p></PanelBody>
        ) : filtered.length === 0 ? (
          <PanelBody><NoResults onClear={() => { setKind("all"); setProject("all"); setQuery(""); }} /></PanelBody>
        ) : (
          <ActivityList items={filtered} />
        )}
      </Panel>
    </div>
  );
}
