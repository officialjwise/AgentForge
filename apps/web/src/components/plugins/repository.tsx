"use client";

import { AlertTriangle, ArrowLeft, GitBranchPlus, Link2, Rocket } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import {
  Alert,
  Button,
  Panel,
  PanelBody,
  PanelHeader,
  TextAreaField,
  TextField,
} from "@agentforge/ui/react";
import { useOrgContext } from "@/preview/context";
import { REPO_NAME, usePlugins, type PluginView } from "@/preview/plugins";
import { useStore } from "@/preview/store";
import type { ProjectBrief, RepositoryChoice, RepositoryOwner } from "@/preview/plugin-types";

/**
 * The three ways a project starts: a new repository, an existing one, or none. They are offered
 * side by side and equally; nothing is chosen for you. Creating a repository pushes nothing: the
 * first commit is a change you review. Only this workspace's GitHub connection is ever listed.
 */

export type RepoBrief = ProjectBrief["repo"];

export const EMPTY_REPO: RepoBrief = {
  owner: "",
  name: "",
  description: "",
  visibility: "private",
  publicConfirmed: false,
  existing: "",
  branch: "",
};

export type RepoErrors = Partial<
  Record<"choice" | "owner" | "name" | "public" | "existing" | "branch", string>
>;

/** Checks a repository choice against what this workspace's GitHub connection can do. */
export function validateRepoChoice(
  choice: RepositoryChoice | null,
  repo: RepoBrief,
  owners: readonly RepositoryOwner[],
): RepoErrors {
  const e: RepoErrors = {};
  if (!choice) {
    e.choice = "Choose how the project starts: a new repository, an existing one, or none.";
    return e;
  }
  if (choice === "create") {
    const owner = owners.find((o) => o.login === repo.owner);
    if (!owner) e.owner = "Choose the account or organization that will own it.";
    else if (!owner.installed) e.owner = `Install the GitHub App on ${owner.login} first.`;
    else if (!owner.canCreate)
      e.owner = `Your workspace policy does not let AgentForge create repositories in ${owner.login}.`;
    if (!REPO_NAME.test(repo.name))
      e.name = "Use letters, numbers, dots, hyphens or underscores, up to 100.";
    else if (
      owner?.repositories.some(
        (r) => r.fullName.toLowerCase() === `${owner.login}/${repo.name}`.toLowerCase(),
      )
    )
      e.name = `${owner.login}/${repo.name} already exists. Choose another name, or connect it instead.`;
    if (repo.visibility === "public" && !repo.publicConfirmed)
      e.public = "Confirm that the repository will be public, or make it private.";
  }
  if (choice === "connect") {
    if (!repo.existing) e.existing = "Choose a repository.";
    else if (!repo.branch) e.branch = "Choose a branch.";
  }
  return e;
}

function ChoiceCard({
  value,
  current,
  name,
  icon,
  title,
  detail,
  onChange,
}: {
  value: RepositoryChoice;
  current: RepositoryChoice | null;
  name: string;
  icon: ReactNode;
  title: string;
  detail: string;
  onChange: (v: RepositoryChoice) => void;
}) {
  return (
    <label className="repo-choice" data-checked={current === value || undefined}>
      <input
        type="radio"
        name={name}
        value={value}
        checked={current === value}
        onChange={() => onChange(value)}
      />
      <span className="repo-choice-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="repo-choice-title">{title}</span>
      <span className="repo-choice-detail">{detail}</span>
    </label>
  );
}

function githubState(view: PluginView): "connected" | "attention" | "none" | "restricted" {
  const conns = view.connectionsFor("github");
  if (conns.some((c) => c.status === "expired" || c.status === "error")) return "attention";
  if (conns.length && view.slice.owners.some((o) => o.installed)) return "connected";
  return view.mayConnect("github") ? "none" : "restricted";
}

export function RepositoryChooser({
  choice,
  repo,
  errors,
  onChoice,
  onRepo,
  onLeave,
  returnPath,
  allowNone = true,
}: {
  choice: RepositoryChoice | null;
  repo: RepoBrief;
  errors: RepoErrors;
  onChoice: (c: RepositoryChoice) => void;
  onRepo: (patch: Partial<RepoBrief>) => void;
  /** Called before leaving for connection setup, so the caller can keep its unsaved brief. */
  onLeave: () => void;
  /** Path inside the workspace to come back to after connecting. */
  returnPath: string;
  allowNone?: boolean;
}) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const router = useRouter();
  const name = useId();
  const [query, setQuery] = useState("");
  const gh = githubState(view);
  const owners = view.slice.owners;
  const installed = owners.filter((o) => o.installed);
  const connectHref = (account?: string) =>
    ctx.href(
      `plugins/github/connect?return=${encodeURIComponent(returnPath)}${account ? `&account=${encodeURIComponent(account)}` : ""}`,
    );
  const leaveTo = (href: string) => {
    onLeave();
    router.push(href);
  };
  const owner = owners.find((o) => o.login === repo.owner);
  const repos = installed
    .flatMap((o) => o.repositories)
    .filter((r) => r.fullName.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = installed
    .flatMap((o) => o.repositories)
    .find((r) => r.fullName === repo.existing);
  const scopes = view
    .connectionsFor("github")
    .flatMap((c) => c.scopes)
    .map((id) => view.listing("github")?.scopes.find((s) => s.id === id)?.label ?? id);

  const needGitHub =
    gh === "connected" ? null : (
      <div className="repo-need">
        {gh === "restricted" ? (
          <>
            <p>{ctx.org?.name} has not approved GitHub for members yet.</p>
            <Link
              href={ctx.href("plugins/github")}
              className="af-btn"
              data-size="sm"
              data-variant="secondary"
            >
              Request access to GitHub
            </Link>
          </>
        ) : (
          <>
            <p>
              {gh === "attention"
                ? "The GitHub connection needs to be renewed first."
                : `Connect GitHub to ${ctx.org?.name} first. You come back here with what you've typed.`}
            </p>
            <Button size="sm" variant="secondary" onClick={() => leaveTo(connectHref())}>
              {gh === "attention" ? "Reconnect GitHub" : "Connect GitHub"}
            </Button>
          </>
        )}
      </div>
    );

  return (
    <fieldset
      id="field-repo-choice"
      tabIndex={-1}
      className="repo-chooser"
      aria-describedby={errors.choice ? `${name}-error` : undefined}
    >
      <legend className="af-label">How does this project start?</legend>
      <div className="repo-choices">
        <ChoiceCard
          value="create"
          current={choice}
          name={name}
          onChange={onChoice}
          icon={<GitBranchPlus size={18} />}
          title="Create a new repository"
          detail="AgentForge creates it on GitHub. Nothing is pushed until you review it."
        />
        <ChoiceCard
          value="connect"
          current={choice}
          name={name}
          onChange={onChoice}
          icon={<Link2 size={18} />}
          title="Connect an existing repository"
          detail="Choose one the GitHub App can already see."
        />
        {allowNone ? (
          <ChoiceCard
            value="none"
            current={choice}
            name={name}
            onChange={onChoice}
            icon={<Rocket size={18} />}
            title="Start without a repository"
            detail="No GitHub needed. Connect one later without losing anything."
          />
        ) : null}
      </div>
      {errors.choice ? (
        <p id={`${name}-error`} className="af-error">
          {errors.choice}
        </p>
      ) : null}

      {choice === "create" ? (
        <div className="repo-panel">
          {needGitHub ?? (
            <div className="stack">
              <div className="af-field">
                <label htmlFor="field-repo-owner" className="af-label">
                  Owner
                </label>
                <select
                  id="field-repo-owner"
                  className="af-select"
                  value={repo.owner}
                  aria-invalid={errors.owner ? true : undefined}
                  aria-describedby={errors.owner ? "field-repo-owner-error" : undefined}
                  onChange={(e) => onRepo({ owner: e.target.value })}
                >
                  <option value="">Choose an account or organization</option>
                  {owners.map((o) => (
                    <option key={o.login} value={o.login}>
                      {o.login} ({o.kind === "organization" ? "organization" : "personal account"})
                      {!o.installed
                        ? ", GitHub App not installed"
                        : !o.canCreate
                          ? ", policy does not allow creating"
                          : ""}
                    </option>
                  ))}
                </select>
                {errors.owner ? (
                  <p id="field-repo-owner-error" className="af-error">
                    {errors.owner}
                  </p>
                ) : null}
                {owner && !owner.installed ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => leaveTo(connectHref(owner.login))}
                  >
                    Install on {owner.login}
                  </Button>
                ) : null}
              </div>
              <TextField
                id="field-repo-name"
                label="Repository name"
                mono
                value={repo.name}
                error={errors.name}
                maxLength={100}
                autoComplete="off"
                onChange={(e) => onRepo({ name: e.target.value })}
              />
              <TextField
                id="field-repo-description"
                label="Description (optional)"
                value={repo.description}
                maxLength={200}
                onChange={(e) => onRepo({ description: e.target.value })}
              />
              <fieldset className="repo-visibility">
                <legend className="af-label">Visibility</legend>
                <label>
                  <input
                    type="radio"
                    name={`${name}-vis`}
                    checked={repo.visibility === "private"}
                    onChange={() => onRepo({ visibility: "private", publicConfirmed: false })}
                  />
                  <span>
                    Private
                    <span className="block subtle text-xs">
                      Only people you give access on GitHub can see it.
                    </span>
                  </span>
                </label>
                <label>
                  <input
                    type="radio"
                    name={`${name}-vis`}
                    checked={repo.visibility === "public"}
                    onChange={() => onRepo({ visibility: "public", publicConfirmed: false })}
                  />
                  <span>
                    Public
                    <span className="block subtle text-xs">Anyone on the internet can see it.</span>
                  </span>
                </label>
              </fieldset>
              {repo.visibility === "public" ? (
                <div className="public-warning" role="note">
                  <AlertTriangle size={18} aria-hidden="true" />
                  <div>
                    <p className="font-medium">Everything in a public repository is public</p>
                    <p className="text-sm">
                      Its code, history, issues and every future commit can be read and copied by
                      anyone, and search engines can index it. Making it private later does not undo
                      copies.
                    </p>
                    <label className="connection-scope">
                      <input
                        id="field-repo-public"
                        type="checkbox"
                        checked={repo.publicConfirmed}
                        aria-invalid={errors.public ? true : undefined}
                        onChange={(e) => onRepo({ publicConfirmed: e.target.checked })}
                      />
                      <span>I understand that this repository will be public</span>
                    </label>
                    {errors.public ? <p className="af-error">{errors.public}</p> : null}
                  </div>
                </div>
              ) : null}
              <p className="repo-destination">
                <span className="subtle">Creates </span>
                <span className="af-mono break-anywhere">
                  {repo.owner || "owner"}/{repo.name || "name"}
                </span>
                <span className="subtle"> on GitHub, </span>
                <strong>{repo.visibility === "public" ? "public" : "private"}</strong>
                <span className="subtle">
                  . Nothing is pushed: the first commit is a change you review.
                </span>
              </p>
            </div>
          )}
        </div>
      ) : null}

      {choice === "connect" ? (
        <div className="repo-panel">
          {needGitHub ?? (
            <div className="stack">
              {owners
                .filter((o) => !o.installed)
                .map((o) => (
                  <p key={o.login} className="text-sm">
                    The GitHub App is not installed on <span className="af-mono">{o.login}</span>,
                    so its repositories are not listed.{" "}
                    <button
                      type="button"
                      className="sd-text-button"
                      onClick={() => leaveTo(connectHref(o.login))}
                    >
                      Install on {o.login}
                    </button>
                  </p>
                ))}
              <TextField
                id="field-repo-search"
                label="Search repositories the GitHub App can see"
                value={query}
                autoComplete="off"
                onChange={(e) => setQuery(e.target.value)}
              />
              {repos.length ? (
                <div
                  role="radiogroup"
                  aria-labelledby="repo-list-label"
                  className="repo-list"
                  id="field-repo-existing"
                >
                  <p id="repo-list-label" className="af-sr-only">
                    Repositories
                  </p>
                  {repos.map((r) => (
                    <label key={r.fullName} className="repo-list-row">
                      <input
                        type="radio"
                        name={`${name}-existing`}
                        checked={repo.existing === r.fullName}
                        onChange={() => onRepo({ existing: r.fullName, branch: r.defaultBranch })}
                      />
                      <span className="af-mono break-anywhere flex-1">{r.fullName}</span>
                      <span className="subtle text-xs">
                        {r.visibility === "public" ? "Public" : "Private"}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="subtle text-sm">
                  {query
                    ? `No repository matches “${query}”.`
                    : "The GitHub App cannot see any repository yet."}
                </p>
              )}
              {errors.existing ? <p className="af-error">{errors.existing}</p> : null}
              {selected ? (
                <>
                  <div className="af-field">
                    <label htmlFor="field-repo-branch" className="af-label">
                      Branch
                    </label>
                    <select
                      id="field-repo-branch"
                      className="af-select"
                      value={repo.branch}
                      onChange={(e) => onRepo({ branch: e.target.value })}
                    >
                      {selected.branches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                          {b === selected.defaultBranch ? " (default)" : ""}
                        </option>
                      ))}
                    </select>
                    {errors.branch ? <p className="af-error">{errors.branch}</p> : null}
                  </div>
                  <div>
                    <p className="af-label">Access the GitHub App has</p>
                    <ul className="dialog-list">
                      {[...new Set(scopes)].map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {choice === "none" ? (
        <div className="repo-panel">
          <p className="text-sm">
            No GitHub authorization is needed. Agents can answer questions and write plans. Connect
            a repository later from the project&apos;s Repositories tab; nothing you do now is lost.
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}

/** Adds a repository to an existing project (its Repositories tab). */
export function ProjectRepositoryPanel({
  projectId,
  projectSlug,
}: {
  projectId: string;
  projectSlug: string;
}) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const store = useStore();
  const initial = useSearchParams().get("add");
  const [choice, setChoice] = useState<RepositoryChoice | null>(
    initial === "create" || initial === "connect" ? initial : null,
  );
  const [repo, setRepo] = useState<RepoBrief>({
    ...EMPTY_REPO,
    owner: view.slice.owners.find((o) => o.canCreate)?.login ?? "",
  });
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const errors = submitted ? validateRepoChoice(choice, repo, view.slice.owners) : {};
  if (!ctx.can("repos.manage")) return null;
  return (
    <Panel aria-labelledby="add-repo-title">
      <PanelHeader
        id="add-repo-title"
        title="Add a repository"
        description="Create one, or connect one you already have."
      />
      <PanelBody>
        <form
          noValidate
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            setFailure(null);
            if (Object.keys(validateRepoChoice(choice, repo, view.slice.owners)).length) return;
            if (choice === "create") {
              const r = view.store.createRepository(view.orgId, repo);
              if (!r.ok) {
                setFailure(REPO_FAILURES[r.reason]);
                return;
              }
              store.attachRepository(ctx.org!.id, projectId, {
                fullName: r.fullName,
                defaultBranch: "main",
                branches: ["main"],
                connection: r.connection,
              });
            } else if (choice === "connect") {
              const found = view.slice.owners
                .flatMap((o) => o.repositories)
                .find((r) => r.fullName === repo.existing)!;
              store.attachRepository(ctx.org!.id, projectId, {
                fullName: found.fullName,
                defaultBranch: repo.branch,
                branches: found.branches,
                connection: "connected",
              });
            }
            setChoice(null);
            setRepo(EMPTY_REPO);
            setSubmitted(false);
          }}
        >
          {failure ? (
            <Alert tone="danger" title="The repository was not created">
              {failure}
            </Alert>
          ) : null}
          <RepositoryChooser
            choice={choice}
            repo={repo}
            errors={errors}
            onChoice={setChoice}
            onRepo={(p) => setRepo((r) => ({ ...r, ...p }))}
            onLeave={() => undefined}
            returnPath={`projects/${projectSlug}?tab=repositories`}
            allowNone={false}
          />
          {choice ? (
            <div>
              <Button type="submit" variant="primary" size="sm">
                {choice === "create" ? "Create repository" : "Connect repository"}
              </Button>{" "}
              <span className="sim-tag">Simulated: no GitHub call</span>
            </div>
          ) : null}
        </form>
      </PanelBody>
    </Panel>
  );
}

export const REPO_FAILURES: Record<
  "policy_denied" | "name_taken" | "invalid_name" | "failed",
  string
> = {
  policy_denied:
    "Your workspace policy, or the GitHub App installation, does not allow creating it there.",
  name_taken: "A repository with that name already exists there.",
  invalid_name: "That name is not allowed.",
  failed: "GitHub refused the request (simulated). Nothing was created. Try again in a moment.",
};

/* Issue composer --------------------------------------------------------------------------- */

export function IssueComposer({ params }: { params: Record<string, string> }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const store = useStore();
  const repo = ctx.scoped.repositories.find((r) => r.id === params.repo);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [labels, setLabels] = useState("");
  const [assignees, setAssignees] = useState<string[]>([]);
  const [reviewed, setReviewed] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<number | null>(null);
  const reviewId = useId();
  if (!repo)
    return (
      <Alert tone="warning" title="Repository not found">
        It may belong to another workspace.{" "}
        <Link href={ctx.href("repositories")}>All repositories</Link>
      </Alert>
    );
  const isPublic =
    view.slice.owners.flatMap((o) => o.repositories).find((r) => r.fullName === repo.fullName)
      ?.visibility === "public";
  const members = ctx.scoped.memberships.map((m) => m.userId);
  const titleError = submitted && !title.trim() ? "Give the issue a title." : undefined;
  const reviewError =
    submitted && !reviewed ? "Confirm that you reviewed what will be published." : undefined;
  const connected = repo.connection === "connected";
  // Any change after the review needs a new review.
  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setReviewed(false);
    };

  if (created !== null)
    return (
      <div className="stack" style={{ maxWidth: "46rem" }}>
        <h1 className="plugin-page-title">Issue created</h1>
        <Alert tone="success" title={`${repo.fullName} issue #${created} (simulated)`}>
          In the product this links to the issue on GitHub. The preview made no GitHub call.
        </Alert>
        <p>
          <Link href={ctx.href(`repositories/${repo.id}`)}>Back to {repo.fullName}</Link>
        </p>
      </div>
    );

  return (
    <div className="stack" style={{ maxWidth: "46rem" }}>
      <div className="plugin-back-row">
        <Link href={ctx.href(`repositories/${repo.id}`)} className="plugin-back">
          <ArrowLeft size={16} aria-hidden="true" /> {repo.fullName}
        </Link>
      </div>
      <h1 className="plugin-page-title">New issue</h1>
      {!connected ? (
        <Alert tone="warning" title="This repository is not connected">
          Connect it before publishing an issue to it.
        </Alert>
      ) : null}
      <form
        noValidate
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (pending) return;
          setSubmitted(true);
          if (!title.trim() || !reviewed || !connected) return;
          setPending(true);
          setTimeout(() => {
            setCreated(100 + (Math.floor(title.length * 7) % 400));
            store.notify(`Issue published to ${repo.fullName} (simulated).`, "success");
          }, 600);
        }}
      >
        <p className="text-sm">
          <span className="subtle">Repository: </span>
          <span className="af-mono">{repo.fullName}</span>
          {isPublic ? <strong> · public</strong> : null}
        </p>
        <TextField
          id="issue-title"
          label="Title"
          value={title}
          error={titleError}
          maxLength={256}
          onChange={(e) => change(setTitle)(e.target.value)}
        />
        <TextAreaField
          id="issue-body"
          label="Description"
          value={body}
          rows={7}
          onChange={(e) => change(setBody)(e.target.value)}
        />
        <TextField
          id="issue-labels"
          label="Labels (comma separated)"
          value={labels}
          onChange={(e) => change(setLabels)(e.target.value)}
        />
        <fieldset className="connection-scopes">
          <legend className="af-label">Assignees</legend>
          {members.map((id) => (
            <label key={id} className="connection-scope">
              <input
                type="checkbox"
                checked={assignees.includes(id)}
                onChange={(e) =>
                  change(setAssignees)(
                    e.target.checked ? [...assignees, id] : assignees.filter((x) => x !== id),
                  )
                }
              />
              <span>{ctx.userName(id)}</span>
            </label>
          ))}
        </fieldset>
        <div className="publication-review">
          <p className="font-medium">What will be published</p>
          <ul className="dialog-list">
            <li>
              To {repo.fullName}
              {isPublic
                ? ", which anyone on the internet can read"
                : ", visible to people with access to it"}
            </li>
            <li>Title: {title.trim() || "(none yet)"}</li>
            <li>Description: {body.trim() ? `${body.trim().length} characters` : "empty"}</li>
            <li>
              Labels: {labels.trim() || "none"} · Assignees:{" "}
              {assignees.length ? assignees.map((id) => ctx.userName(id)).join(", ") : "nobody"}
            </li>
          </ul>
          <label className="connection-scope" htmlFor={reviewId}>
            <input
              id={reviewId}
              type="checkbox"
              checked={reviewed}
              onChange={(e) => setReviewed(e.target.checked)}
            />
            <span>I reviewed what will be published</span>
          </label>
          {reviewError ? <p className="af-error">{reviewError}</p> : null}
        </div>
        <div>
          <Button type="submit" variant="primary" pending={pending} disabled={!connected}>
            {pending ? "Publishing…" : "Publish issue"}
          </Button>{" "}
          <span className="sim-tag">Simulated: no GitHub call</span>
        </div>
      </form>
    </div>
  );
}
