"use client";

import { useState, type FormEvent } from "react";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Panel,
  PanelBody,
  PanelHeader,
  SelectField,
  TextField,
} from "@agentforge/ui/react";
import { apiClient, newIdempotencyKey } from "@/api/client";
import { memberName } from "@/api/members";
import {
  createEnvironment,
  deleteEnvironment,
  listEnvironments,
  listProjectMembers,
  removeProjectMember,
  renameEnvironment,
  setProjectMember,
  type Environment,
  type EnvironmentClass,
  type Project,
  type ProjectMember,
  type ProjectRole,
} from "@/api/projects";
import { readCandidates } from "@/api/teams";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { allows } from "@/lib/live-sections";
import type { Problem } from "@/lib/problems";
import { useLiveOrganization } from "./settings/organization";
import { Loading, LiveProblem, useRead } from "./settings/shared";

/**
 * A project's access and environments, on the project's page. What the person may do comes from
 * the project's own `permissions`. An archived project answers a change with 409 `archived`, so it
 * shows both read-only. Environment health, address, region, automatic deployment, protection and
 * variables have no source yet and are said to be unavailable, never shown as sample values.
 */

export const PROJECT_ROLES = [
  "project_admin",
  "project_maintainer",
  "project_developer",
  "project_viewer",
] as const satisfies readonly ProjectRole[];

export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  project_admin: "Project admin",
  project_maintainer: "Maintainer",
  project_developer: "Developer",
  project_viewer: "Viewer",
};

/* Access ---------------------------------------------------------------------------------------- */

export function ProjectAccess({ project }: { project: Project }) {
  const org = useLiveOrganization();
  const manage = allows(project, "project.member.manage") && project.status === "active";
  const [first, reload] = useRead(() => listProjectMembers(apiClient(), org.id, project.id));
  const [rows, setRows] = useState<ProjectMember[] | null>(null);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const body = () => {
    if (first.state === "loading") return <Loading what="the project’s people" />;
    if (first.state === "failed")
      return <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />;
    const shown = rows ?? first.data.data;
    const next = cursor === undefined ? first.data.nextCursor : cursor;
    const showMore = async () => {
      if (!next) return;
      setBusy("more");
      setProblem(null);
      const result = await listProjectMembers(apiClient(), org.id, project.id, next);
      setBusy(null);
      if (result.ok) {
        const seen = new Set(shown.map((m) => m.user_id));
        setRows([...shown, ...result.data.data.filter((m) => !seen.has(m.user_id))]);
        setCursor(result.data.nextCursor);
      } else setProblem(result.problem);
    };
    const changeRole = async (m: ProjectMember, role: ProjectRole) => {
      setBusy(m.user_id);
      setProblem(null);
      const result = await setProjectMember(apiClient(), org.id, project.id, m.user_id, role);
      setBusy(null);
      if (result.ok) setRows(shown.map((x) => (x.user_id === m.user_id ? result.data : x)));
      else setProblem(result.problem);
    };
    const remove = async (m: ProjectMember) => {
      setBusy(m.user_id);
      setProblem(null);
      const result = await removeProjectMember(apiClient(), org.id, project.id, m.user_id);
      setBusy(null);
      if (result.ok) setRows(shown.filter((x) => x.user_id !== m.user_id));
      else setProblem(result.problem);
    };
    return (
      <>
        {problem ? <LiveProblem problem={problem} /> : null}
        {shown.length === 0 ? (
          <p className="sd-empty" role="status">
            Nobody has a role in this project yet.
          </p>
        ) : (
          <ul className="sd-list">
            {shown.map((m) => (
              <li key={m.user_id} className="sd-list-row">
                <div className="sd-list-main">
                  <Avatar name={memberName(m)} size="sm" />
                  <div className="min-w-0">
                    <p className="font-medium break-anywhere">{memberName(m)}</p>
                    {m.email && m.name ? (
                      <p className="sd-row-hint break-anywhere">{m.email}</p>
                    ) : null}
                  </div>
                </div>
                <div className="sd-list-actions">
                  {manage ? (
                    <>
                      <SelectField
                        label={`Role of ${memberName(m)}`}
                        hideLabel
                        value={m.role}
                        disabled={busy !== null}
                        onChange={(e) => void changeRole(m, e.target.value as ProjectRole)}
                      >
                        {PROJECT_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {PROJECT_ROLE_LABELS[r]}
                          </option>
                        ))}
                      </SelectField>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={() => void remove(m)}
                      >
                        {busy === m.user_id ? "Saving…" : "Remove"}
                        <span className="af-sr-only">
                          {" "}
                          {memberName(m)} from {project.name}
                        </span>
                      </Button>
                    </>
                  ) : (
                    <Badge tone="neutral">{PROJECT_ROLE_LABELS[m.role]}</Badge>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {next ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy !== null}
            onClick={() => void showMore()}
          >
            {busy === "more" ? "Loading…" : "Show more people"}
          </Button>
        ) : null}
        {manage ? (
          <AddProjectMember
            project={project}
            already={new Set(shown.map((m) => m.user_id))}
            onAdded={(m) => {
              setRows([...shown.filter((x) => x.user_id !== m.user_id), m]);
            }}
          />
        ) : null}
      </>
    );
  };

  return (
    <Panel>
      <PanelHeader
        title="Access"
        description={
          project.visibility === "private"
            ? "Only the people here, and the organization’s owners, admins and auditors, can see this project. Each person’s role decides what they may do in it."
            : "Every member of the organization can see this project. Each person’s role here decides what they may do in it."
        }
      />
      <PanelBody>{body()}</PanelBody>
    </Panel>
  );
}

function AddProjectMember({
  project,
  already,
  onAdded,
}: {
  project: Project;
  /** People already shown with a role here; giving one a role again only changes it. */
  already: ReadonlySet<string>;
  onAdded: (member: ProjectMember) => void;
}) {
  const org = useLiveOrganization();
  const [candidates, reload] = useRead(() => readCandidates(apiClient(), org.id));
  const [person, setPerson] = useState("");
  const [role, setRole] = useState<ProjectRole>("project_developer");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  if (candidates.state === "loading") return <Loading what="the organization’s members" />;
  if (candidates.state === "failed")
    return (
      <LiveProblem
        problem={candidates.problem}
        retryAfter={candidates.retryAfter}
        onRetry={reload}
      />
    );
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!person || busy) return;
    setBusy(true);
    setProblem(null);
    const result = await setProjectMember(apiClient(), org.id, project.id, person, role);
    setBusy(false);
    if (result.ok) {
      setPerson("");
      onAdded(result.data);
    } else setProblem(result.problem);
  };
  const { complete } = candidates.data;
  const members = candidates.data.members.filter((m) => !already.has(m.user_id));
  if (members.length === 0 && complete)
    return (
      <p className="sd-footnote">Every member of {org.name} already has a role in this project.</p>
    );
  return (
    <form className="sd-inline-form sd-inline-row" onSubmit={(e) => void onSubmit(e)}>
      <SelectField
        id="project-access-person"
        label="Give a person a role"
        value={person}
        hint={
          complete
            ? undefined
            : `Lists the first ${candidates.data.members.length} members of ${org.name}.`
        }
        onChange={(e) => setPerson(e.target.value)}
      >
        <option value="">Choose a person…</option>
        {members.map((m) => (
          <option key={m.user_id} value={m.user_id}>
            {memberName(m)}
            {m.email && m.name ? ` (${m.email})` : ""}
          </option>
        ))}
      </SelectField>
      <SelectField
        id="project-access-role"
        label="Role"
        value={role}
        onChange={(e) => setRole(e.target.value as ProjectRole)}
      >
        {PROJECT_ROLES.map((r) => (
          <option key={r} value={r}>
            {PROJECT_ROLE_LABELS[r]}
          </option>
        ))}
      </SelectField>
      <Button type="submit" variant="secondary" disabled={!person || busy}>
        {busy ? "Adding…" : "Add"}
      </Button>
      {problem ? <LiveProblem problem={problem} /> : null}
    </form>
  );
}

/* Environments ---------------------------------------------------------------------------------- */

export const ENVIRONMENT_CLASSES = [
  "development",
  "test",
  "staging",
  "production",
] as const satisfies readonly EnvironmentClass[];

export const ENVIRONMENT_CLASS_LABELS: Record<EnvironmentClass, string> = {
  development: "Development",
  test: "Test",
  staging: "Staging",
  production: "Production",
};

const ENVIRONMENT_NAME = /^[a-z0-9][a-z0-9-]*$/;
export const ENVIRONMENT_NAME_MAX = 63;

/** The contract's rule for an environment's name, said at the field. */
export function environmentNameError(name: string): string | null {
  if (name === "") return "Enter a name.";
  if (name.length > ENVIRONMENT_NAME_MAX || !ENVIRONMENT_NAME.test(name))
    return `Use up to ${ENVIRONMENT_NAME_MAX} lowercase letters, numbers and hyphens, starting with a letter or number.`;
  return null;
}

/** A name already used in the project is a 409 without a reason; an archived project has one. */
function nameTaken(problem: Problem): boolean {
  return problem.code === "resource.conflict" && problem.reason === undefined;
}

export function ProjectEnvironments({ project }: { project: Project }) {
  const org = useLiveOrganization();
  const manage = allows(project, "environment.manage") && project.status === "active";
  const [first, reload] = useRead(() => listEnvironments(apiClient(), org.id, project.id));
  const [rows, setRows] = useState<Environment[] | null>(null);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // The name typed in the rename form, kept here so it survives reading the list again.
  const [renameDraft, setRenameDraft] = useState("");
  // Whether the list was read again because a rename was refused as out of date.
  const [reread, setReread] = useState(false);
  const startRename = (env: Environment) => {
    setRenaming(env.id);
    setRenameDraft(env.name);
    setReread(false);
  };
  // After a 412 the list is read again from the start, so the next rename sends the new revision.
  const readAgain = () => {
    setRows(null);
    setCursor(undefined);
    setProblem(null);
    setReread(true);
    reload();
  };

  const body = () => {
    if (first.state === "loading") return <Loading what="the environments" />;
    if (first.state === "failed")
      return <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />;
    const shown = rows ?? first.data.data;
    const next = cursor === undefined ? first.data.nextCursor : cursor;
    const showMore = async () => {
      if (!next) return;
      setBusy("more");
      setProblem(null);
      const result = await listEnvironments(apiClient(), org.id, project.id, next);
      setBusy(null);
      if (result.ok) {
        const seen = new Set(shown.map((e) => e.id));
        setRows([...shown, ...result.data.data.filter((e) => !seen.has(e.id))]);
        setCursor(result.data.nextCursor);
      } else setProblem(result.problem);
    };
    const remove = async (env: Environment) => {
      setBusy(env.id);
      setProblem(null);
      const result = await deleteEnvironment(apiClient(), org.id, project.id, env.id);
      setBusy(null);
      setDeleting(null);
      if (result.ok) setRows(shown.filter((x) => x.id !== env.id));
      else setProblem(result.problem);
    };
    // Read again after a refused rename, and the environment is not among the rows read now.
    const renameGone = reread && renaming !== null && !shown.some((e) => e.id === renaming);
    return (
      <>
        {problem ? <LiveProblem problem={problem} /> : null}
        {renameGone ? (
          <Alert tone="info" title="The environment you were renaming is not in this list now">
            {next
              ? "It may be further on: show more environments to find it. The name you typed is kept."
              : "Someone may have deleted it, or you can no longer see it. Nothing was renamed."}
          </Alert>
        ) : null}
        {shown.length === 0 ? (
          <p className="sd-empty" role="status">
            No environments yet.
          </p>
        ) : (
          <ul className="sd-list">
            {shown.map((env) => (
              <li key={env.id} className="sd-list-row">
                {renaming === env.id ? (
                  <RenameEnvironment
                    project={project}
                    environment={env}
                    name={renameDraft}
                    onName={setRenameDraft}
                    reread={reread}
                    onStale={readAgain}
                    onDone={(renamed) => {
                      setRenaming(null);
                      setReread(false);
                      if (renamed) setRows(shown.map((x) => (x.id === env.id ? renamed : x)));
                    }}
                  />
                ) : (
                  <>
                    <div className="sd-list-main">
                      <div className="min-w-0">
                        <p className="af-mono break-anywhere">{env.name}</p>
                        <p className="sd-row-hint">Health, address and region: not available yet</p>
                      </div>
                    </div>
                    <div className="sd-list-actions">
                      <Badge tone={env.class === "production" ? "warning" : "neutral"}>
                        {ENVIRONMENT_CLASS_LABELS[env.class]}
                      </Badge>
                      {manage ? (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy !== null}
                            onClick={() => startRename(env)}
                          >
                            Rename<span className="af-sr-only"> {env.name}</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy !== null}
                            onClick={() => setDeleting(env.id)}
                          >
                            Delete<span className="af-sr-only"> {env.name}</span>
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </>
                )}
                {deleting === env.id ? (
                  <InlineConfirm
                    title={`Delete ${env.name}?`}
                    confirmLabel={busy === env.id ? "Deleting…" : "Delete environment"}
                    danger
                    onCancel={() => setDeleting(null)}
                    onConfirm={() => void remove(env)}
                  >
                    The environment is removed from {project.name}.
                    {env.class === "production"
                      ? " Changing a production environment may ask you to confirm with a second factor first."
                      : ""}
                  </InlineConfirm>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {next ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy !== null}
            onClick={() => void showMore()}
          >
            {busy === "more" ? "Loading…" : "Show more environments"}
          </Button>
        ) : null}
        {manage ? (
          <NewEnvironment
            project={project}
            onCreated={(env) => setRows([...shown.filter((x) => x.id !== env.id), env])}
          />
        ) : null}
      </>
    );
  };

  return (
    <Panel>
      <PanelHeader
        title="Environments"
        description="Where this project's work is deployed. Automatic deployment, protection and variables arrive with the deployment service."
      />
      <PanelBody>{body()}</PanelBody>
    </Panel>
  );
}

function NewEnvironment({
  project,
  onCreated,
}: {
  project: Project;
  onCreated: (env: Environment) => void;
}) {
  const org = useLiveOrganization();
  const [name, setName] = useState("");
  const [cls, setCls] = useState<EnvironmentClass>("development");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per environment: kept while the same one is sent again, replaced when it changes.
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setProblem(null);
    const invalid = environmentNameError(name);
    setError(invalid);
    if (invalid) {
      document.getElementById("environment-name")?.focus();
      return;
    }
    const body = { name, class: cls };
    const signature = JSON.stringify(body);
    const key = attempt?.body === signature ? attempt.key : newIdempotencyKey();
    setAttempt({ body: signature, key });
    setBusy(true);
    const result = await createEnvironment(apiClient(), org.id, project.id, body, key);
    setBusy(false);
    if (result.ok) {
      setName("");
      setAttempt(null);
      onCreated(result.data);
    } else if (nameTaken(result.problem)) {
      setError("This project already has an environment with this name.");
      document.getElementById("environment-name")?.focus();
    } else setProblem(result.problem);
  };
  return (
    <form className="sd-inline-form sd-inline-row" onSubmit={(e) => void onSubmit(e)} noValidate>
      <TextField
        id="environment-name"
        label="New environment"
        mono
        value={name}
        error={error ?? undefined}
        maxLength={ENVIRONMENT_NAME_MAX}
        autoComplete="off"
        onChange={(e) => setName(e.target.value)}
      />
      <SelectField
        id="environment-class"
        label="Kind"
        value={cls}
        onChange={(e) => setCls(e.target.value as EnvironmentClass)}
      >
        {ENVIRONMENT_CLASSES.map((c) => (
          <option key={c} value={c}>
            {ENVIRONMENT_CLASS_LABELS[c]}
          </option>
        ))}
      </SelectField>
      <Button type="submit" variant="secondary" pending={busy}>
        {busy ? "Adding…" : "Add environment"}
      </Button>
      {problem ? <LiveProblem problem={problem} /> : null}
    </form>
  );
}

/**
 * Renaming against the revision the list was read at; a newer one is a 412, and "Reload" reads
 * the list again (`onStale`). The typed name is the list's (`name`), so it is kept meanwhile.
 */
function RenameEnvironment({
  project,
  environment,
  name,
  onName,
  reread,
  onStale,
  onDone,
}: {
  project: Project;
  environment: Environment;
  name: string;
  onName: (name: string) => void;
  reread: boolean;
  onStale: () => void;
  onDone: (renamed: Environment | null) => void;
}) {
  const org = useLiveOrganization();
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const field = `environment-rename-${environment.id}`;
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (name === environment.name) return onDone(null);
    setProblem(null);
    const invalid = environmentNameError(name);
    setError(invalid);
    if (invalid) return;
    setBusy(true);
    const result = await renameEnvironment(apiClient(), org.id, project.id, environment, name);
    setBusy(false);
    if (result.ok) onDone(result.data);
    else if (nameTaken(result.problem))
      setError("This project already has an environment with this name.");
    else setProblem(result.problem);
  };
  return (
    <form className="sd-inline-form sd-inline-row" onSubmit={(e) => void onSubmit(e)} noValidate>
      <TextField
        id={field}
        label={`New name for ${environment.name}`}
        mono
        value={name}
        error={error ?? undefined}
        maxLength={ENVIRONMENT_NAME_MAX}
        autoComplete="off"
        autoFocus
        onChange={(e) => onName(e.target.value)}
      />
      <Button type="submit" variant="secondary" pending={busy}>
        {busy ? "Saving…" : "Save"}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={() => onDone(null)}>
        Cancel
      </Button>
      {reread && !problem ? (
        <Alert tone="info" title="Updated to the latest version">
          Someone else changed this environment. The list now shows its current name, and the name
          you typed is kept. Save again to rename it.
        </Alert>
      ) : null}
      {problem?.code === "precondition.failed" ? (
        <Alert
          tone="warning"
          title="This environment changed elsewhere"
          actions={
            <Button size="sm" variant="secondary" onClick={onStale}>
              Reload
            </Button>
          }
        >
          Someone else changed it after the list was read, so it was not renamed. Reload the list;
          the name you typed is kept.
        </Alert>
      ) : problem ? (
        <LiveProblem problem={problem} />
      ) : null}
    </form>
  );
}
