"use client";

import { ArrowUp, ChevronDown, FolderKanban, GitBranch, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button, SegmentedControl } from "@agentforge/ui/react";
import { MODEL_PROFILES, settingRegistry } from "@/data/preview";
import { useOrgContext } from "@/preview/context";
import { usePreviewState, useStore, type ComposerDraft } from "@/preview/store";
import type { Effort, PermissionMode } from "@/preview/types";
import { TASK_ACTIVE } from "@/components/screens/shared";

export const MODES: readonly { value: PermissionMode; label: string; help: string }[] = [
  { value: "ask", label: "Ask", help: "Answers questions about the code. Reads only; changes nothing." },
  { value: "plan", label: "Plan", help: "Proposes a plan and waits for your approval before any edit." },
  { value: "edit", label: "Edit", help: "Edits files in an isolated branch; every edit is reviewable." },
  { value: "agent", label: "Agent", help: "Edits and runs tests on its own. Merges and deployments still need approval." },
];

const EFFORTS: readonly Effort[] = ["low", "medium", "high"];

/** A task title from the description: its first sentence or line, at most 90 characters. */
export function titleFrom(prompt: string): string {
  const first = prompt.trim().split(/\n|(?<=[.!?])\s/)[0]?.trim() ?? "";
  return first.length > 90 ? `${first.slice(0, 87).trimEnd()}…` : first;
}

export type ComposerErrors = Partial<Record<"prompt" | "projectId" | "repoId", string>>;

export function validateComposer(d: Pick<ComposerDraft, "prompt" | "projectId" | "repoId" | "permissionMode">): ComposerErrors {
  const e: ComposerErrors = {};
  const p = d.prompt.trim();
  if (!p) e.prompt = "Describe what you want done.";
  else if (p.length < 20) e.prompt = "Describe the task in at least 20 characters so the plan has something to work from.";
  else if (d.prompt.length > 4000) e.prompt = "The description can be at most 4,000 characters.";
  if (!d.projectId) e.projectId = "Choose a project.";
  if ((d.permissionMode === "edit" || d.permissionMode === "agent") && !d.repoId) e.repoId = "Edit and Agent modes need a connected repository.";
  return e;
}

/**
 * The task composer on Home and on New task. One draft per organization lives in the preview store,
 * so it survives opening Settings, moving between pages and switching back to the organization; it is
 * never carried into another organization. Project comes first; repository, branch, agent, model,
 * effort and permission mode are revealed when wanted.
 */
export function TaskComposer({ initial, autoFocus, labelledBy }: { initial?: Partial<ComposerDraft>; autoFocus?: boolean; labelledBy?: string }) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const { ui } = usePreviewState();
  const orgId = ctx.org!.id;
  const id = useId();
  const orgSettings = ctx.data.orgSettings[orgId] ?? {};
  const projects = ctx.scoped.projects.filter((p) => p.status !== "archived");

  const fallback = (key: string): unknown => ui.userSettings[key] ?? orgSettings[key] ?? settingRegistry.find((d) => d.key === key)?.default;
  const defaults: ComposerDraft = {
    prompt: "",
    projectId: projects.length === 1 ? projects[0]!.id : "",
    repoId: "",
    branch: "",
    agentId: "software-engineer",
    model: String(fallback("models.default.profile") ?? "anthropic-balanced"),
    effort: EFFORTS.find((v) => v === fallback("models.default.effort")) ?? "medium",
    permissionMode: MODES.find((m) => m.value === fallback("coding.me.permissionMode"))?.value ?? "plan",
    expanded: false,
  };
  const stored = ui.drafts[orgId];
  const draft: ComposerDraft = { ...defaults, ...stored, ...(stored ? {} : withRepo(initial ?? {})) };
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  function withRepo(patch: Partial<ComposerDraft>): Partial<ComposerDraft> {
    const next = { ...patch };
    if (patch.projectId !== undefined && patch.repoId === undefined) {
      const first = ctx.scoped.repositories.find((r) => r.projectId === patch.projectId && r.connection === "connected");
      next.repoId = first?.id ?? "";
      next.branch = first?.defaultBranch ?? "";
    }
    if (patch.repoId !== undefined && patch.branch === undefined) next.branch = ctx.scoped.repositories.find((r) => r.id === patch.repoId)?.defaultBranch ?? "";
    return next;
  }
  function set(patch: Partial<ComposerDraft>) {
    store.saveDraft(orgId, { ...draft, ...withRepo(patch) });
  }

  const repos = ctx.scoped.repositories.filter((r) => r.projectId === draft.projectId);
  const repo = repos.find((r) => r.id === draft.repoId) ?? null;
  const project = projects.find((p) => p.id === draft.projectId) ?? null;
  const errors = validateComposer(draft);
  const show = (k: keyof ComposerErrors) => (submitted ? errors[k] : undefined);
  const maxRuns = orgSettings["agents.maxConcurrentRuns"];
  const running = ctx.scoped.tasks.filter((t) => TASK_ACTIVE.has(t.status)).length;
  const atLimit = typeof maxRuns === "number" && maxRuns > 0 && running >= maxRuns;
  const mode = MODES.find((m) => m.value === draft.permissionMode)!;
  const canCreate = ctx.can("tasks.create");
  const optionsId = `${id}-options`;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending || !canCreate) return;
    setSubmitted(true);
    const first = (["prompt", "projectId", "repoId"] as const).find((k) => errors[k]);
    if (first) {
      if (first === "repoId") set({ expanded: true });
      queueMicrotask(() => document.getElementById(`${id}-${first}`)?.focus());
      return;
    }
    setPending(true);
    const task = store.createTask({
      orgId,
      projectId: draft.projectId,
      repoId: draft.repoId || null,
      branch: draft.branch || null,
      title: titleFrom(draft.prompt),
      prompt: draft.prompt.trim(),
      agentId: draft.agentId,
      model: draft.model,
      effort: draft.effort,
      permissionMode: draft.permissionMode,
    });
    router.push(ctx.href(`tasks/${task.id}`));
  }

  if (!canCreate) {
    return <p className="composer-readonly">Your role can read tasks but not start them. Ask an owner or admin for a role that can build.</p>;
  }

  return (
    <form className="composer" onSubmit={onSubmit} noValidate aria-labelledby={labelledBy} data-pending={pending || undefined}>
      <label htmlFor={`${id}-prompt`} className="af-sr-only">
        Describe the task
      </label>
      <textarea
        ref={promptRef}
        id={`${id}-prompt`}
        className="composer-input"
        rows={3}
        placeholder="Describe a change, a bug to fix or a question about the code…"
        value={draft.prompt}
        autoFocus={autoFocus}
        aria-invalid={show("prompt") ? true : undefined}
        aria-describedby={`${id}-prompt-help${show("prompt") ? ` ${id}-prompt-error` : ""}`}
        onChange={(e) => set({ prompt: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      {show("prompt") ? (
        <p id={`${id}-prompt-error`} className="af-error composer-error">
          {errors.prompt}
        </p>
      ) : null}
      <div className="composer-bar">
        <label className="composer-chip" data-invalid={show("projectId") ? true : undefined}>
          <FolderKanban size={14} aria-hidden="true" />
          <select id={`${id}-projectId`} aria-label="Project" value={draft.projectId} aria-invalid={show("projectId") ? true : undefined} aria-describedby={show("projectId") ? `${id}-projectId-error` : undefined} onChange={(e) => set({ projectId: e.target.value })}>
            <option value="">Choose a project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <ChevronDown size={13} aria-hidden="true" className="subtle" />
        </label>
        {project && repo ? (
          <span className="composer-context">
            <GitBranch size={13} aria-hidden="true" /> <span className="truncate">{repo.fullName}</span> · <span className="af-mono">{draft.branch}</span>
          </span>
        ) : project ? (
          <span className="composer-context">No repository: questions and plans only</span>
        ) : null}
        <span className="composer-spacer" />
        <button type="button" className="composer-toggle" aria-expanded={draft.expanded} aria-controls={optionsId} onClick={() => set({ expanded: !draft.expanded })}>
          <SlidersHorizontal size={14} aria-hidden="true" /> {mode.label} · {draft.effort[0]!.toUpperCase() + draft.effort.slice(1)}
          <span className="af-sr-only"> (task options)</span>
        </button>
        <Button type="submit" variant="primary" size="sm" pending={pending} aria-label={pending ? "Starting task" : "Start task"} className="composer-send">
          <ArrowUp size={16} aria-hidden="true" />
        </Button>
      </div>
      {show("projectId") ? (
        <p id={`${id}-projectId-error`} className="af-error composer-error">
          {errors.projectId}
        </p>
      ) : null}
      <div id={optionsId} className="composer-options" hidden={!draft.expanded}>
        <div className="composer-fields">
          <label className="af-field">
            <span className="af-label">Repository</span>
            <select id={`${id}-repoId`} className="af-select" value={draft.repoId} disabled={!draft.projectId} aria-invalid={show("repoId") ? true : undefined} aria-describedby={show("repoId") ? `${id}-repoId-error` : undefined} onChange={(e) => set({ repoId: e.target.value })}>
              <option value="">No repository (questions and plans only)</option>
              {repos.map((r) => (
                <option key={r.id} value={r.id} disabled={r.connection !== "connected"}>
                  {r.fullName}
                  {r.connection !== "connected" ? ` (${r.connection.replace("_", " ")})` : ""}
                </option>
              ))}
            </select>
            {show("repoId") ? (
              <span id={`${id}-repoId-error`} className="af-error">
                {errors.repoId}
              </span>
            ) : null}
          </label>
          <label className="af-field">
            <span className="af-label">Base branch</span>
            <select className="af-select" value={draft.branch} disabled={!repo} onChange={(e) => set({ branch: e.target.value })}>
              {repo ? (
                repo.branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))
              ) : (
                <option value="">Choose a repository first</option>
              )}
            </select>
          </label>
          <label className="af-field">
            <span className="af-label">Agent</span>
            <select className="af-select" value={draft.agentId} onChange={(e) => set({ agentId: e.target.value })}>
              {ctx.data.agents.map((a) => (
                <option key={a.id} value={a.id} disabled={a.availability !== "first_runtime"}>
                  {a.name}
                  {a.availability !== "first_runtime" ? " (not yet available)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="af-field">
            <span className="af-label">Model profile</span>
            <select className="af-select" value={draft.model} onChange={(e) => set({ model: e.target.value })}>
              {MODEL_PROFILES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="composer-fields">
          <div className="af-field">
            <span className="af-label">Effort</span>
            <SegmentedControl name={`${id}-effort`} legend="Effort" value={draft.effort} onChange={(v) => set({ effort: v })} options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]} />
          </div>
          <div className="af-field">
            <span className="af-label">Permission mode</span>
            <SegmentedControl name={`${id}-mode`} legend="Permission mode" value={draft.permissionMode} onChange={(v) => set({ permissionMode: v })} options={MODES} />
          </div>
        </div>
        <p className="composer-help" aria-live="polite">
          {mode.help} Defaults come from Settings › Models.
        </p>
      </div>
      <p id={`${id}-prompt-help`} className="composer-foot">
        <span>Simulated: starting runs a short scripted sequence in this tab; no model is called and no code runs.</span>
        {atLimit ? <span className="tone-warning"> {running} tasks are active, the organization limit. A new one waits in the queue.</span> : null}
        <span className="composer-kbd">
          <kbd className="kbd">⌘</kbd>
          <kbd className="kbd">Enter</kbd> to start
        </span>
      </p>
      {draft.prompt || stored ? (
        <button
          type="button"
          className="sd-text-button composer-clear"
          onClick={() => {
            store.saveDraft(orgId, null);
            setSubmitted(false);
            promptRef.current?.focus();
          }}
        >
          Clear draft
        </button>
      ) : null}
      {projects.length === 0 ? (
        <p className="composer-error">
          A task belongs to a project.{" "}
          {ctx.can("projects.create") ? <Link href={ctx.href("projects/new")}>Create a project first</Link> : "Ask an owner or admin to create one."}
        </p>
      ) : null}
    </form>
  );
}
