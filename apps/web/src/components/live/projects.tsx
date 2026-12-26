"use client";

import { FolderKanban, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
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
import { apiClient, newIdempotencyKey } from "@/api/client";
import {
  createProject,
  getProject,
  listProjects,
  PROJECT_LOOKUP_PAGE_SIZE,
  PROJECT_LOOKUP_PAGES,
  PROJECT_QUERY_MAX,
  setProjectArchived,
  updateProject,
  type Project,
  type ProjectChange,
  type ProjectStatus,
} from "@/api/projects";
import { Time } from "@/components/Time";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { FilterSelect, NoResults, SearchBox } from "@/components/workspace/controls";
import { DetailList, ListRow, PageHeader, Status } from "@/components/workspace/page-parts";
import { allows } from "@/lib/live-sections";
import { describeProblem, type Problem } from "@/lib/problems";
import {
  PROJECT_DESCRIPTION_MAX,
  PROJECT_NAME_MAX,
  PROJECT_SLUG_MAX,
  projectBody,
  suggestProjectSlug,
  validateLiveProject,
  type ProjectDraft,
  type ProjectErrors,
} from "@/lib/project-address";
import { PROJECT_ROLE_LABELS, ProjectAccess, ProjectEnvironments } from "./project-panels";
import { useLiveOrganization } from "./settings/organization";
import { Loading, LiveProblem, useNow, useRead } from "./settings/shared";
import { useProjectScope, useProjectsChanged } from "./workspace/shell";

/**
 * The live Projects pages (3D-4): the organization's projects, a new project and one project, on
 * the server's answers. What a person may do with a project comes from its own `permissions`; the
 * API refuses anything else and says why. Repositories, tasks, changes, tests and deployments need
 * services that are not connected yet, so they are marked as planned instead of drawn empty.
 */

/** How long typing pauses before the search goes to the API. Enter searches at once. */
export const PROJECT_SEARCH_DELAY_MS = 300;
/** Projects read per page of the list. */
export const PROJECT_PAGE = 25;

export const VISIBILITY_LABELS: Record<Project["visibility"], string> = {
  private: "Private",
  organization: "Visible to the organization",
};

/** The route of a project inside its organization. */
export function projectHref(orgSlug: string, projectSlug: string): string {
  return `/${orgSlug}/projects/${projectSlug}`;
}

/* The list -------------------------------------------------------------------------------------- */

type StatusFilter = "all" | ProjectStatus;

/** `/{org}/projects`: search and status go to the API; more rows load on request. */
export function LiveProjects() {
  const m = useLiveOrganization();
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const stopTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const onQuery = (value: string) => {
    setQuery(value);
    stopTimer();
    timer.current = setTimeout(() => setApplied(value.trim()), PROJECT_SEARCH_DELAY_MS);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    stopTimer();
    setApplied(query.trim());
  };
  const clear = () => {
    stopTimer();
    setQuery("");
    setApplied("");
    setStatus("all");
  };
  const mayCreate = allows(m, "project.create");
  return (
    <div className="stack">
      <PageHeader
        title="Projects"
        lede="Each project groups repositories, tasks, reviews, tests and deployments."
        actions={
          mayCreate ? (
            <Link href={`/${m.slug}/projects/new`} className="af-btn" data-variant="primary">
              <Plus size={16} aria-hidden="true" /> New project
            </Link>
          ) : null
        }
      />
      <Panel>
        <PanelBody>
          <form className="toolbar" role="search" aria-label="Projects" onSubmit={onSubmit}>
            <SearchBox
              label="Search projects"
              value={query}
              onChange={(v) => onQuery(v.slice(0, PROJECT_QUERY_MAX))}
              placeholder="Name or address"
            />
            <FilterSelect
              label="Status"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: "All statuses" },
                { value: "active", label: "Active" },
                { value: "archived", label: "Archived" },
              ]}
            />
          </form>
        </PanelBody>
        <ProjectResults
          key={`${applied}\u0000${status}`}
          q={applied}
          status={status === "all" ? null : status}
          mayCreate={mayCreate}
          onClear={clear}
        />
      </Panel>
    </div>
  );
}

/** Rows not already shown, so a page that shifted while reading does not repeat a project. */
export function appendProjects(shown: readonly Project[], next: readonly Project[]): Project[] {
  const seen = new Set(shown.map((p) => p.id));
  return [...shown, ...next.filter((p) => !seen.has(p.id))];
}

function ProjectResults({
  q,
  status,
  mayCreate,
  onClear,
}: {
  q: string;
  status: ProjectStatus | null;
  mayCreate: boolean;
  onClear: () => void;
}) {
  const m = useLiveOrganization();
  const [first, reload] = useRead(() =>
    listProjects(apiClient(), m.id, { q, status, limit: PROJECT_PAGE }),
  );
  const [more, setMore] = useState<{ rows: Project[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreProblem, setMoreProblem] = useState<Problem | null>(null);
  const now = useNow();
  if (first.state === "loading")
    return (
      <PanelBody>
        <Loading what="projects" />
      </PanelBody>
    );
  if (first.state === "failed")
    return (
      <PanelBody>
        <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />
      </PanelBody>
    );
  const rows = more ? more.rows : first.data.data;
  const cursor = more ? more.cursor : first.data.nextCursor;
  const showMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    setMoreProblem(null);
    const result = await listProjects(apiClient(), m.id, {
      q,
      status,
      cursor,
      limit: PROJECT_PAGE,
    });
    setLoadingMore(false);
    if (result.ok)
      setMore({ rows: appendProjects(rows, result.data.data), cursor: result.data.nextCursor });
    else setMoreProblem(result.problem);
  };
  if (rows.length === 0)
    return (
      <PanelBody>
        {q || status ? (
          <NoResults onClear={onClear} />
        ) : (
          <EmptyState
            icon={<FolderKanban size={22} />}
            title="No projects yet"
            actions={
              mayCreate ? (
                <Link href={`/${m.slug}/projects/new`} className="af-btn" data-variant="primary">
                  Create a project
                </Link>
              ) : undefined
            }
          >
            {mayCreate
              ? "Projects appear here once someone creates one."
              : "Projects appear here once an owner, admin or member creates one and you can see it."}
          </EmptyState>
        )}
      </PanelBody>
    );
  return (
    <>
      <PanelBody>
        <p className="text-xs muted" role="status" aria-live="polite" style={{ margin: 0 }}>
          {cursor ? `The first ${rows.length} projects` : `${rows.length} projects`}
        </p>
      </PanelBody>
      <ul className="row-list">
        {rows.map((p) => (
          <ListRow
            key={p.id}
            href={projectHref(m.slug, p.slug)}
            title={p.name}
            aside={<Status value={p.status} />}
            meta={
              <>
                <span className="af-mono break-anywhere">{p.slug}</span>
                <span aria-hidden="true">·</span>
                <span>{p.visibility === "private" ? "Private" : "Organization"}</span>
                <span aria-hidden="true">·</span>
                <span>
                  updated <Time iso={p.updated_at} now={now} />
                </span>
              </>
            }
          >
            {p.description ? <span className="clamp-2 muted text-sm">{p.description}</span> : null}
          </ListRow>
        ))}
      </ul>
      {moreProblem || cursor ? (
        <PanelBody>
          {moreProblem ? (
            <LiveProblem problem={moreProblem} onRetry={() => void showMore()} />
          ) : null}
          {cursor ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={loadingMore}
              onClick={() => void showMore()}
            >
              {loadingMore ? "Loading…" : "Show more projects"}
            </Button>
          ) : null}
        </PanelBody>
      ) : null}
    </>
  );
}

/* A new project --------------------------------------------------------------------------------- */

const FIELDS = ["name", "slug", "description"] as const;

/**
 * The server's refusals that belong to a field: a taken or reserved address, and fields the
 * contract's validation names. Anything else is shown as a refusal of the whole form.
 */
export function projectFieldErrors(problem: Problem): ProjectErrors | null {
  if (problem.code === "resource.conflict" && problem.reason !== "archived")
    return {
      slug:
        problem.reason === "address_reserved"
          ? "This address is reserved. Choose another."
          : "This address is taken. Choose another.",
    };
  const fields = describeProblem(problem).fields;
  if (problem.code !== "request.validation_failed" || fields.length === 0) return null;
  const out: ProjectErrors = {};
  for (const f of fields) {
    if (f.pointer === "/name") out.name = "This name can’t be accepted.";
    if (f.pointer === "/slug") out.slug = "This address can’t be accepted.";
    if (f.pointer === "/description") out.description = "This description can’t be accepted.";
  }
  return Object.keys(out).length ? out : null;
}

const EMPTY_DRAFT: ProjectDraft = { name: "", slug: "", description: "", visibility: "private" };

/** `/{org}/projects/new`. */
export function LiveNewProject() {
  const m = useLiveOrganization();
  const router = useRouter();
  const projectsChanged = useProjectsChanged();
  const [draft, setDraft] = useState<ProjectDraft>(EMPTY_DRAFT);
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<ProjectErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  // The key is kept while the same project is sent again, and replaced when it changes: the server
  // refuses a key that comes back with a different request.
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);
  const list = `/${m.slug}/projects`;
  const dirty =
    draft.name !== "" ||
    draft.slug !== "" ||
    draft.description !== "" ||
    draft.visibility !== EMPTY_DRAFT.visibility;

  useEffect(() => {
    if (!dirty || busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  if (!allows(m, "project.create"))
    return (
      <div className="stack" style={{ maxWidth: "46rem" }}>
        <PageHeader title="New project" />
        <Alert tone="warning" title="You can't create projects with this role">
          An owner, admin or member of {m.name} can create one.
        </Alert>
      </div>
    );

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setProblem(null);
    const found = validateLiveProject(draft);
    setErrors(found);
    const first = FIELDS.find((f) => found[f]);
    if (first) {
      document.getElementById(`project-${first}`)?.focus();
      return;
    }
    const body = projectBody(draft);
    const signature = JSON.stringify(body);
    const key = attempt?.body === signature ? attempt.key : newIdempotencyKey();
    setAttempt({ body: signature, key });
    setBusy(true);
    const result = await createProject(apiClient(), m.id, body, key);
    if (result.ok) {
      projectsChanged();
      router.push(projectHref(m.slug, result.data.slug));
      return;
    }
    setBusy(false);
    const fieldErrors = projectFieldErrors(result.problem);
    if (fieldErrors) {
      setErrors(fieldErrors);
      const field = FIELDS.find((f) => fieldErrors[f]);
      if (field) document.getElementById(`project-${field}`)?.focus();
    } else setProblem(result.problem);
  }

  return (
    <div className="stack" style={{ maxWidth: "46rem" }}>
      <PageHeader
        title="New project"
        lede="Give it a name and an address. Connecting a repository comes later."
      />
      <form onSubmit={(e) => void onCreate(e)} noValidate>
        <Panel>
          <PanelHeader title="Project details" description="You can change all of this later." />
          <PanelBody>
            <div className="stack" style={{ gap: "1.25rem" }}>
              <ProjectFields
                draft={draft}
                errors={errors}
                onDraft={(change, field) => {
                  if (field === "slug") setSlugEdited(true);
                  setDraft((d) => {
                    const next = { ...d, ...change };
                    if (field === "name" && !slugEdited) next.slug = suggestProjectSlug(next.name);
                    return next;
                  });
                }}
              />
              <Alert tone="info" title="Planned">
                Choosing how the project starts, with a new repository or one you already have,
                arrives with the repository service.
              </Alert>
              {problem ? <LiveProblem problem={problem} /> : null}
            </div>
          </PanelBody>
          <div className="form-actions">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => (dirty ? setConfirmLeave(true) : router.push(list))}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" pending={busy}>
              {busy ? "Creating…" : "Create project"}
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
            <Button variant="danger" onClick={() => router.push(list)}>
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

/** The fields of a project, for creating and for changing one. */
function ProjectFields({
  draft,
  errors,
  onDraft,
}: {
  draft: ProjectDraft;
  errors: ProjectErrors;
  onDraft: (change: Partial<ProjectDraft>, field: keyof ProjectDraft) => void;
}) {
  const m = useLiveOrganization();
  return (
    <>
      <TextField
        id="project-name"
        label="Project name"
        value={draft.name}
        error={errors.name}
        required
        maxLength={PROJECT_NAME_MAX}
        autoComplete="off"
        onChange={(e) => onDraft({ name: e.target.value }, "name")}
      />
      <TextField
        id="project-slug"
        label="Address"
        hint={`Lowercase letters, numbers and hyphens. The project will be at /${m.slug}/projects/${draft.slug || "your-project"}.`}
        mono
        value={draft.slug}
        error={errors.slug}
        required
        maxLength={PROJECT_SLUG_MAX}
        autoComplete="off"
        onChange={(e) => onDraft({ slug: e.target.value }, "slug")}
      />
      <TextAreaField
        id="project-description"
        label="Description (optional)"
        hint={`${draft.description.length} of ${PROJECT_DESCRIPTION_MAX} characters.`}
        value={draft.description}
        error={errors.description}
        maxLength={PROJECT_DESCRIPTION_MAX}
        onChange={(e) => onDraft({ description: e.target.value }, "description")}
      />
      <SelectField
        id="project-visibility"
        label="Visibility"
        value={draft.visibility}
        onChange={(e) =>
          onDraft({ visibility: e.target.value as ProjectDraft["visibility"] }, "visibility")
        }
      >
        <option value="private">Private: only people you add</option>
        <option value="organization">Organization: every member can see it</option>
      </SelectField>
    </>
  );
}

/* One project ----------------------------------------------------------------------------------- */

/** `/{org}/projects/{project}`: the project the workspace frame found at this address. */
export function LiveProject() {
  const scope = useProjectScope();
  const m = useLiveOrganization();
  if (!scope || (scope.project.state === "done" && scope.project.data === null))
    return <ProjectNotFound orgSlug={m.slug} complete={scope?.complete ?? true} />;
  if (scope.project.state === "loading") return <Loading what="the project" />;
  if (scope.project.state === "failed")
    return (
      <LiveProblem
        problem={scope.project.problem}
        retryAfter={scope.project.retryAfter}
        onRetry={scope.reload}
      />
    );
  return (
    <ProjectView key={scope.project.data!.id} project={scope.project.data!} onRead={scope.reload} />
  );
}

/**
 * The same state for a project that does not exist and a private one the person may not see, so
 * the page says nothing about projects they can't open. When the search stopped at its limit
 * first, the page says that instead of "not found": the project may be further on.
 */
function ProjectNotFound({ orgSlug, complete }: { orgSlug: string; complete: boolean }) {
  return (
    <div className="stack">
      {complete ? (
        <PageHeader
          title="Project not found"
          lede="There is no project at this address that you can open."
        />
      ) : (
        <PageHeader
          title="Couldn't find this project"
          lede={`It isn't among the first ${PROJECT_LOOKUP_PAGES * PROJECT_LOOKUP_PAGE_SIZE} projects whose name or address matches this one. Search for it by name on the Projects page.`}
        />
      )}
      <div>
        <Link href={`/${orgSlug}/projects`} className="af-btn" data-variant="secondary">
          All projects
        </Link>
      </div>
    </div>
  );
}

function ProjectView({ project: read, onRead }: { project: Project; onRead: () => void }) {
  const m = useLiveOrganization();
  const router = useRouter();
  const projectsChanged = useProjectsChanged();
  const now = useNow();
  // The project as last answered by the server: the read, each change's own answer, or a newer
  // read of the same project (the frame reads it again), whichever has the higher revision.
  const [answered, setProject] = useState(read);
  const project = read.revision > answered.revision ? read : answered;
  const archived = project.status === "archived";
  const changed = (next: Project) => {
    setProject(next);
    projectsChanged();
    if (next.slug !== project.slug) router.replace(projectHref(m.slug, next.slug));
    else onRead();
  };
  return (
    <div className="stack">
      <PageHeader title={project.name} lede={project.description || undefined} />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={project.status} />
        <span className="af-mono break-anywhere">{project.slug}</span>
        <span>{VISIBILITY_LABELS[project.visibility]}</span>
        {project.role ? <span>Your role: {PROJECT_ROLE_LABELS[project.role]}</span> : null}
      </div>
      {archived ? <ArchivedNotice project={project} onChanged={changed} /> : null}
      <div className="split">
        <div className="stack">
          {!archived && allows(project, "project.update") ? (
            <EditProject project={project} onChanged={changed} />
          ) : null}
          {!archived && allows(project, "project.archive") ? (
            <ArchiveProject project={project} onChanged={changed} />
          ) : null}
          {allows(project, "project.member.read") ? <ProjectAccess project={project} /> : null}
          {allows(project, "environment.read") ? <ProjectEnvironments project={project} /> : null}
          <Alert tone="info" title="Planned">
            Repositories, tasks, changes, tests and deployments open here as their services arrive.
          </Alert>
        </div>
        <Panel>
          <PanelHeader title="Details" />
          <PanelBody>
            <DetailList
              items={[
                { term: "Address", value: <span className="af-mono">{project.slug}</span> },
                { term: "Visibility", value: VISIBILITY_LABELS[project.visibility] },
                { term: "Created", value: <Time iso={project.created_at} now={now} /> },
                { term: "Updated", value: <Time iso={project.updated_at} now={now} /> },
              ]}
            />
          </PanelBody>
        </Panel>
      </div>
    </div>
  );
}

/** The fields that differ from the project, as the change to send. */
export function projectChange(project: Project, draft: ProjectDraft): ProjectChange {
  const body = projectBody(draft);
  const change: ProjectChange = {};
  if (body.name !== project.name) change.name = body.name;
  if (body.slug !== project.slug) change.slug = body.slug;
  if ((body.description ?? "") !== project.description) change.description = body.description ?? "";
  if (body.visibility !== project.visibility) change.visibility = body.visibility;
  return change;
}

function draftOf(project: Project): ProjectDraft {
  return {
    name: project.name,
    slug: project.slug,
    description: project.description,
    visibility: project.visibility,
  };
}

/**
 * The draft on top of a newer version of the project: a field the person had not changed takes the
 * newer value, and a field they had changed keeps theirs. Otherwise saving would quietly put back
 * what somebody else changed.
 */
export function rebaseDraft(
  draft: ProjectDraft,
  before: ProjectDraft,
  after: ProjectDraft,
): ProjectDraft {
  return {
    name: draft.name === before.name ? after.name : draft.name,
    slug: draft.slug === before.slug ? after.slug : draft.slug,
    description: draft.description === before.description ? after.description : draft.description,
    visibility: draft.visibility === before.visibility ? after.visibility : draft.visibility,
  };
}

/**
 * Changing the project against the revision it was read at; a newer one is a 412. "Reload and keep
 * my changes" reads the project and puts the draft on top of it, so the next save goes against that
 * revision.
 */
function EditProject({
  project,
  onChanged,
}: {
  project: Project;
  onChanged: (next: Project) => void;
}) {
  const m = useLiveOrganization();
  const [draft, setDraft] = useState<ProjectDraft>(() => draftOf(project));
  // The version the draft started from, to tell the fields the person changed from the others.
  const [base, setBase] = useState<ProjectDraft>(() => draftOf(project));
  const [errors, setErrors] = useState<ProjectErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rebased, setRebased] = useState(false);
  const change = projectChange(project, draft);
  const dirty = Object.keys(change).length > 0;

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (busy || !dirty) return;
    setProblem(null);
    setSaved(false);
    const found = validateLiveProject(draft);
    setErrors(found);
    const first = FIELDS.find((f) => found[f]);
    if (first) {
      document.getElementById(`project-${first}`)?.focus();
      return;
    }
    setBusy(true);
    const result = await updateProject(apiClient(), m.id, project, change);
    setBusy(false);
    if (result.ok) {
      setDraft(draftOf(result.data));
      setBase(draftOf(result.data));
      setSaved(true);
      setRebased(false);
      onChanged(result.data);
      return;
    }
    const fieldErrors = projectFieldErrors(result.problem);
    if (fieldErrors) {
      setErrors(fieldErrors);
      const field = FIELDS.find((f) => fieldErrors[f]);
      if (field) document.getElementById(`project-${field}`)?.focus();
    } else setProblem(result.problem);
  }

  async function readAgain() {
    setBusy(true);
    const result = await getProject(apiClient(), m.id, project.id);
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setDraft((d) => rebaseDraft(d, base, draftOf(result.data)));
    setBase(draftOf(result.data));
    setProblem(null);
    setRebased(true);
    onChanged(result.data);
  }

  return (
    <form onSubmit={(e) => void onSave(e)} noValidate>
      <Panel>
        <PanelHeader
          title="Project details"
          description="Changing the address changes its links."
        />
        <PanelBody>
          <div className="stack" style={{ gap: "1.25rem" }}>
            <ProjectFields
              draft={draft}
              errors={errors}
              onDraft={(c) => {
                setSaved(false);
                setDraft((d) => ({ ...d, ...c }));
              }}
            />
            {problem?.code === "precondition.failed" ? (
              <Alert
                tone="warning"
                title="This project changed elsewhere"
                actions={
                  <Button size="sm" variant="secondary" onClick={() => void readAgain()}>
                    Reload and keep my changes
                  </Button>
                }
              >
                Someone else saved a change after you opened it, so yours was not saved. Reload to
                see their version; the fields you changed keep what you typed.
              </Alert>
            ) : problem ? (
              <LiveProblem problem={problem} />
            ) : null}
            {rebased ? (
              <Alert tone="info" title="Updated to the latest version">
                Someone else changed this project. Fields you had not changed now show their values,
                and your own changes are kept. Check them, then save again.
              </Alert>
            ) : null}
            {saved ? (
              <p className="text-sm muted" role="status">
                Saved.
              </p>
            ) : null}
          </div>
        </PanelBody>
        <div className="form-actions">
          <Button
            variant="ghost"
            disabled={busy || !dirty}
            onClick={() => {
              setDraft(draftOf(project));
              setBase(draftOf(project));
              setErrors({});
              setProblem(null);
              setRebased(false);
            }}
          >
            Undo changes
          </Button>
          <Button type="submit" variant="primary" pending={busy} disabled={!dirty}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </Panel>
    </form>
  );
}

/** Archiving or restoring: one `Idempotency-Key` per step, kept when the same step is retried. */
function useArchiveStep(project: Project, onChanged: (next: Project) => void) {
  const m = useLiveOrganization();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [key, setKey] = useState<{ archived: boolean; key: string } | null>(null);
  const run = async (archived: boolean) => {
    if (busy) return;
    const k = key?.archived === archived ? key.key : newIdempotencyKey();
    setKey({ archived, key: k });
    setBusy(true);
    setProblem(null);
    const result = await setProjectArchived(apiClient(), m.id, project.id, archived, k);
    setBusy(false);
    if (result.ok) {
      setKey(null);
      onChanged(result.data);
    } else setProblem(result.problem);
  };
  return { busy, problem, run };
}

function ArchiveProject({
  project,
  onChanged,
}: {
  project: Project;
  onChanged: (next: Project) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const step = useArchiveStep(project, onChanged);
  return (
    <Panel>
      <PanelHeader
        title="Archive"
        description="An archived project can be read, not changed. It can be restored."
      />
      <PanelBody>
        {confirming ? (
          <InlineConfirm
            title={`Archive ${project.name}?`}
            confirmLabel={step.busy ? "Archiving…" : "Archive project"}
            danger
            onConfirm={() => void step.run(true)}
            onCancel={() => setConfirming(false)}
          >
            Nobody can change it or start work in it until it is restored.
          </InlineConfirm>
        ) : (
          <Button variant="secondary" onClick={() => setConfirming(true)}>
            Archive project
          </Button>
        )}
        {step.problem ? <LiveProblem problem={step.problem} /> : null}
      </PanelBody>
    </Panel>
  );
}

/** An archived project can be read and restored, not changed (a change answers 409 `archived`). */
function ArchivedNotice({
  project,
  onChanged,
}: {
  project: Project;
  onChanged: (next: Project) => void;
}) {
  const step = useArchiveStep(project, onChanged);
  const mayRestore = allows(project, "project.archive");
  return (
    <>
      <Alert
        tone="info"
        title="This project is archived"
        actions={
          mayRestore ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={step.busy}
              onClick={() => void step.run(false)}
            >
              {step.busy ? "Restoring…" : "Restore project"}
            </Button>
          ) : undefined
        }
      >
        It can be read, not changed.{" "}
        {mayRestore ? "" : "An owner, an admin or a project admin can restore it."}
      </Alert>
      {step.problem ? <LiveProblem problem={step.problem} /> : null}
    </>
  );
}
