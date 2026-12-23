"use client";

import {
  ArrowUp,
  AudioLines,
  Check,
  ChevronDown,
  Cloud,
  FolderKanban,
  GitBranch,
  Laptop,
  Plus,
  Puzzle,
  Server,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@agentforge/ui/react";
import { MODEL_PROFILES, settingRegistry } from "@/data/preview";
import { useOrgContext } from "@/preview/context";
import { usePlugins } from "@/preview/plugins";
import { usePreviewState, useStore, type ComposerDraft } from "@/preview/store";
import type { Effort, PermissionMode } from "@/preview/types";
import { TASK_ACTIVE } from "@/components/screens/shared";
import { MenuButton, type MenuItem } from "./Menu";
import { DictationButton, DictationStrip, TalkDialog, useDictation } from "./VoiceInput";
import { appendDictation } from "./voice";

export const MODES: readonly { value: PermissionMode; label: string; help: string }[] = [
  {
    value: "ask",
    label: "Ask",
    help: "Answers questions about the code. Reads only; changes nothing.",
  },
  {
    value: "plan",
    label: "Plan",
    help: "Proposes a plan and waits for your approval before any edit.",
  },
  {
    value: "edit",
    label: "Edit",
    help: "Edits files in an isolated branch; every edit is reviewable.",
  },
  {
    value: "agent",
    label: "Agent",
    help: "Edits and runs tests on its own. Merges and deployments still need approval.",
  },
];

const EFFORTS: readonly Effort[] = ["low", "medium", "high"];

/** A task title from the description: its first sentence or line, at most 90 characters. */
export function titleFrom(prompt: string): string {
  const first =
    prompt
      .trim()
      .split(/\n|(?<=[.!?])\s/)[0]
      ?.trim() ?? "";
  return first.length > 90 ? `${first.slice(0, 87).trimEnd()}…` : first;
}

export type ComposerErrors = Partial<Record<"prompt" | "projectId" | "repoId", string>>;

export function validateComposer(
  d: Pick<ComposerDraft, "prompt" | "projectId" | "repoId" | "permissionMode">,
): ComposerErrors {
  const e: ComposerErrors = {};
  const p = d.prompt.trim();
  if (!p) e.prompt = "Describe what you want done.";
  else if (p.length < 20)
    e.prompt =
      "Describe the task in at least 20 characters so the plan has something to work from.";
  else if (d.prompt.length > 4000) e.prompt = "The description can be at most 4,000 characters.";
  if (!d.projectId) e.projectId = "Choose a project.";
  if ((d.permissionMode === "edit" || d.permissionMode === "agent") && !d.repoId)
    e.repoId = "Edit and Agent modes need a connected repository.";
  return e;
}

/**
 * The task composer on Home and on New task. One draft per organization lives in the preview store,
 * so it survives opening Settings, moving between pages and switching back to the organization; it is
 * never carried into another organization. The text box comes first; under it are pickers for the
 * project, repository and branch, where it runs, and the model, each a menu. Dictation and the voice
 * conversation run on the device and only ever fill the text box: nothing starts until you send.
 */
export function TaskComposer({
  initial,
  autoFocus,
  labelledBy,
  suggestions,
  incomingPrompt,
  onIncomingUsed,
}: {
  initial?: Partial<ComposerDraft>;
  autoFocus?: boolean;
  labelledBy?: string;
  suggestions?: readonly string[];
  /** Text handed over from search (⌘ Enter): it replaces the draft's text once, then the caller drops it. */
  incomingPrompt?: string | null;
  onIncomingUsed?: () => void;
}) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const plugins = usePlugins();
  const { ui } = usePreviewState();
  const orgId = ctx.org!.id;
  const id = useId();
  const orgSettings = ctx.data.orgSettings[orgId] ?? {};
  const projects = ctx.scoped.projects.filter((p) => p.status !== "archived");

  const fallback = (key: string): unknown =>
    ui.userSettings[key] ?? orgSettings[key] ?? settingRegistry.find((d) => d.key === key)?.default;
  const defaults: ComposerDraft = {
    prompt: "",
    projectId: projects.length === 1 ? projects[0]!.id : "",
    repoId: "",
    branch: "",
    agentId: "software-engineer",
    model: String(fallback("models.default.profile") ?? "anthropic-balanced"),
    effort: EFFORTS.find((v) => v === fallback("models.default.effort")) ?? "medium",
    permissionMode:
      MODES.find((m) => m.value === fallback("coding.me.permissionMode"))?.value ?? "plan",
    expanded: false,
  };
  const stored = ui.drafts[orgId];
  const draft: ComposerDraft = {
    ...defaults,
    ...stored,
    ...(stored ? {} : withRepo(initial ?? {})),
  };
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  function withRepo(patch: Partial<ComposerDraft>): Partial<ComposerDraft> {
    const next = { ...patch };
    if (patch.projectId !== undefined && patch.repoId === undefined) {
      const first = ctx.scoped.repositories.find(
        (r) => r.projectId === patch.projectId && r.connection === "connected",
      );
      next.repoId = first?.id ?? "";
      next.branch = first?.defaultBranch ?? "";
    }
    if (patch.repoId !== undefined && patch.branch === undefined)
      next.branch = ctx.scoped.repositories.find((r) => r.id === patch.repoId)?.defaultBranch ?? "";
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
  const [talking, setTalking] = useState(false);
  const took = useRef<string | null>(null);
  useEffect(() => {
    if (!incomingPrompt || took.current === incomingPrompt) return;
    took.current = incomingPrompt;
    store.saveDraft(orgId, { ...draft, prompt: incomingPrompt.slice(0, 4000) });
    onIncomingUsed?.();
    // Runs once per handed-over text; the draft at that moment is the one to keep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingPrompt]);
  const dictation = useDictation((text) => {
    const current = store.get().ui.drafts[orgId]?.prompt ?? draft.prompt;
    set({ prompt: appendDictation(current, text) });
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending || !canCreate) return;
    setSubmitted(true);
    const first = (["prompt", "projectId", "repoId"] as const).find((k) => errors[k]);
    if (first) {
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
    return (
      <p className="composer-readonly">
        Your role can read tasks but not start them. Ask an owner or admin for a role that can
        build.
      </p>
    );
  }

  const effortLabel = draft.effort[0]!.toUpperCase() + draft.effort.slice(1);
  const model = MODEL_PROFILES.find((m) => m.id === draft.model);
  const agents = ctx.data.agents.filter((a) => a.availability === "first_runtime");
  const connected = repos.filter((r) => r.connection === "connected");
  const unavailable = repos.filter((r) => r.connection !== "connected");

  const modeItems: MenuItem[] = [
    { type: "heading", label: "Permission mode" },
    ...MODES.map((m): MenuItem => ({
      type: "action",
      label: m.label,
      detail: m.help,
      current: m.value === draft.permissionMode,
      onSelect: () => set({ permissionMode: m.value }),
    })),
  ];
  const projectItems: MenuItem[] = [
    { type: "heading", label: "Projects" },
    ...projects.map((p): MenuItem => ({
      type: "action",
      label: p.name,
      detail: p.slug,
      current: p.id === draft.projectId,
      icon: <FolderKanban size={15} />,
      onSelect: () => set({ projectId: p.id }),
    })),
    ...(ctx.can("projects.create")
      ? [
          { type: "separator" } as MenuItem,
          {
            type: "link",
            href: ctx.href("projects/new"),
            label: "New project",
            icon: <Plus size={15} />,
          } as MenuItem,
        ]
      : []),
  ];
  const repoItems: MenuItem[] = [
    { type: "heading", label: "Repository" },
    {
      type: "action",
      label: "No repository",
      detail: "Questions and plans only",
      current: !draft.repoId,
      onSelect: () => set({ repoId: "" }),
    },
    ...connected.map((r): MenuItem => ({
      type: "action",
      label: r.fullName,
      detail: `Default branch ${r.defaultBranch}`,
      current: r.id === draft.repoId,
      icon: <GitBranch size={15} />,
      onSelect: () => set({ repoId: r.id }),
    })),
    ...unavailable.map((r): MenuItem => ({
      type: "link",
      href: ctx.href(`repositories/${r.id}`),
      label: r.fullName,
      detail: `${r.connection.replace("_", " ")}: open to fix`,
      icon: <GitBranch size={15} />,
    })),
    ...(project && ctx.can("repos.manage")
      ? [
          { type: "separator" } as MenuItem,
          {
            type: "link",
            href: ctx.href(`projects/${project.slug}?tab=repositories&add=create`),
            label: "Create a new repository",
            icon: <Plus size={15} />,
          } as MenuItem,
          {
            type: "link",
            href: ctx.href(`projects/${project.slug}?tab=repositories&add=connect`),
            label: "Connect an existing repository",
            icon: <GitBranch size={15} />,
          } as MenuItem,
        ]
      : []),
    ...(repo
      ? [
          { type: "heading", label: "Base branch" } as MenuItem,
          ...repo.branches.map((b): MenuItem => ({
            type: "action",
            label: b.name,
            current: b.name === draft.branch,
            onSelect: () => set({ branch: b.name }),
          })),
        ]
      : []),
  ];
  const planned = (where: string) => () =>
    store.notify(
      `${where} is planned and not available in this preview. Tasks run in the sample cloud sandbox.`,
    );
  const runsOnItems: MenuItem[] = [
    { type: "heading", label: "Runs on" },
    {
      type: "action",
      label: "Cloud sandbox",
      detail: "Sample: an isolated workspace per task",
      current: true,
      icon: <Cloud size={15} />,
      onSelect: () => undefined,
    },
    {
      type: "action",
      label: "This computer",
      detail: "Planned: through the Forge CLI",
      icon: <Laptop size={15} />,
      onSelect: planned("Running on this computer"),
    },
    {
      type: "action",
      label: "Your own machines",
      detail: "Planned: registered backends",
      icon: <Server size={15} />,
      onSelect: planned("Running on your own machines"),
    },
  ];
  const mine = plugins.catalogue.filter(
    (l) => plugins.isMine(l.id) && l.availability === "available",
  );
  const picked = plugins.slice.composerTools.filter((id) => mine.some((l) => l.id === id));
  const toolItems: MenuItem[] = [
    { type: "heading", label: mine.length ? "Use in this task" : "No plugins connected here" },
    ...mine.map((l): MenuItem => ({
      type: "action",
      label: l.name,
      detail:
        l.kind === "skill"
          ? "Skill: instructions, no access"
          : "Connector: changes are reviewed first",
      current: picked.includes(l.id),
      icon: <Puzzle size={15} />,
      onSelect: () => plugins.store.toggleComposerTool(plugins.orgId, l.id),
    })),
    { type: "separator" },
    { type: "link", href: ctx.href("plugins"), label: "Browse plugins", icon: <Plus size={15} /> },
  ];
  const modelItems: MenuItem[] = [
    { type: "heading", label: "Model profile" },
    ...MODEL_PROFILES.map((m): MenuItem => ({
      type: "action",
      label: m.label,
      current: m.id === draft.model,
      onSelect: () => set({ model: m.id }),
    })),
    { type: "heading", label: "Effort" },
    ...EFFORTS.map((e): MenuItem => ({
      type: "action",
      label: e[0]!.toUpperCase() + e.slice(1),
      current: e === draft.effort,
      onSelect: () => set({ effort: e }),
    })),
    { type: "heading", label: "Agent" },
    ...agents.map((a): MenuItem => ({
      type: "action",
      label: a.name,
      detail: a.summary,
      current: a.id === draft.agentId,
      onSelect: () => set({ agentId: a.id }),
    })),
  ];

  return (
    <form
      className="composer"
      onSubmit={onSubmit}
      noValidate
      aria-labelledby={labelledBy}
      data-pending={pending || undefined}
    >
      <div
        className="composer-card"
        data-invalid={show("prompt") ? true : undefined}
        data-listening={dictation.state === "recording" || undefined}
      >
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
        <DictationStrip dictation={dictation} />
        <div className="composer-bar">
          <MenuButton
            className="composer-chip"
            items={modeItems}
            menuLabel="Permission mode"
            placement="below"
          >
            <Check size={15} aria-hidden="true" />
            <span>{mode.label}</span>
            <span className="af-sr-only">, permission mode</span>
            <ChevronDown size={14} aria-hidden="true" className="subtle" />
          </MenuButton>
          <MenuButton
            className="composer-chip composer-tools"
            items={toolItems}
            menuLabel="Tools and plugins"
            placement="below"
          >
            <Puzzle size={15} aria-hidden="true" />
            <span className="composer-tools-text">
              {picked.length
                ? `${picked.length} ${picked.length === 1 ? "tool" : "tools"}`
                : "Tools"}
            </span>
            <span className="af-sr-only">, tools and plugins</span>
            <ChevronDown size={14} aria-hidden="true" className="subtle composer-tools-chevron" />
          </MenuButton>
          <span className="composer-spacer" />
          <DictationButton dictation={dictation} disabled={pending} />
          <button
            type="button"
            className="composer-icon"
            data-tip="Talk to AgentForge"
            aria-label="Talk to AgentForge"
            aria-haspopup="dialog"
            aria-expanded={talking}
            disabled={pending}
            onClick={() => {
              dictation.cancel();
              setTalking(true);
            }}
          >
            <AudioLines size={18} aria-hidden="true" />
          </button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            pending={pending}
            aria-label={pending ? "Starting task" : "Start task"}
            className="composer-send"
          >
            <ArrowUp size={17} aria-hidden="true" />
          </Button>
        </div>
      </div>
      {show("prompt") ? (
        <p id={`${id}-prompt-error`} className="af-error composer-error">
          {errors.prompt}
        </p>
      ) : null}

      <div className="composer-pickers" role="group" aria-label="Task settings">
        <MenuButton
          id={`${id}-projectId`}
          className="composer-picker"
          items={projectItems}
          menuLabel="Project"
          invalid={Boolean(show("projectId"))}
          describedBy={show("projectId") ? `${id}-projectId-error` : undefined}
        >
          <FolderKanban size={15} aria-hidden="true" />
          <span className="truncate">{project ? project.name : "Choose a project"}</span>
          <span className="af-sr-only">, project</span>
          <ChevronDown size={14} aria-hidden="true" className="subtle" />
        </MenuButton>
        {project ? (
          <MenuButton
            id={`${id}-repoId`}
            className="composer-picker"
            items={repoItems}
            menuLabel="Repository and branch"
            invalid={Boolean(show("repoId"))}
            describedBy={show("repoId") ? `${id}-repoId-error` : undefined}
          >
            <GitBranch size={15} aria-hidden="true" />
            <span className="truncate">{repo ? repo.fullName : "No repository"}</span>
            {repo ? <span className="af-mono composer-branch">{draft.branch}</span> : null}
            <span className="af-sr-only">, repository and branch</span>
            <ChevronDown size={14} aria-hidden="true" className="subtle" />
          </MenuButton>
        ) : null}
        <MenuButton className="composer-picker" items={runsOnItems} menuLabel="Runs on">
          <Cloud size={15} aria-hidden="true" />
          <span>Cloud sandbox</span>
          <span className="af-sr-only">, runs on</span>
          <ChevronDown size={14} aria-hidden="true" className="subtle" />
        </MenuButton>
        <MenuButton
          className="composer-picker"
          items={modelItems}
          menuLabel="Model, effort and agent"
          align="end"
        >
          <Sparkles size={15} aria-hidden="true" />
          <span className="truncate">{model?.label ?? draft.model}</span>
          <span className="subtle">· {effortLabel}</span>
          <span className="af-sr-only">, model and effort</span>
          <ChevronDown size={14} aria-hidden="true" className="subtle" />
        </MenuButton>
      </div>
      {show("projectId") ? (
        <p id={`${id}-projectId-error`} className="af-error composer-error">
          {errors.projectId}
        </p>
      ) : null}
      {show("repoId") ? (
        <p id={`${id}-repoId-error`} className="af-error composer-error">
          {errors.repoId}
        </p>
      ) : null}

      {suggestions && !draft.prompt ? (
        <ul className="composer-suggestions" aria-label="Suggestions">
          {suggestions.map((text) => (
            <li key={text}>
              <button
                type="button"
                className="suggestion"
                onClick={() => {
                  set({ prompt: text });
                  promptRef.current?.focus();
                }}
              >
                {text}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <p id={`${id}-prompt-help`} className="composer-foot">
        <span>
          {mode.help} Simulated: starting runs a short scripted sequence in this tab; no model is
          called and no code runs.
        </span>
        {atLimit ? (
          <span className="tone-warning">
            {" "}
            {running} tasks are active, the organization limit. A new one waits in the queue.
          </span>
        ) : null}
        <span className="composer-kbd">
          <kbd className="kbd">⌘</kbd>
          <kbd className="kbd">Enter</kbd> to start
        </span>
        {draft.prompt || stored ? (
          <button
            type="button"
            className="sd-text-button composer-clear"
            onClick={() => {
              dictation.cancel();
              store.saveDraft(orgId, null);
              setSubmitted(false);
              promptRef.current?.focus();
            }}
          >
            Clear draft
          </button>
        ) : null}
      </p>
      {projects.length === 0 ? (
        <p className="composer-error">
          A task belongs to a project.{" "}
          {ctx.can("projects.create") ? (
            <Link href={ctx.href("projects/new")}>Create a project first</Link>
          ) : (
            "Ask an owner or admin to create one."
          )}
        </p>
      ) : null}
      <TalkDialog
        open={talking}
        onClose={() => setTalking(false)}
        onUseDraft={(text) => {
          set({ prompt: appendDictation(draft.prompt, text) });
          queueMicrotask(() => promptRef.current?.focus());
        }}
      />
    </form>
  );
}
