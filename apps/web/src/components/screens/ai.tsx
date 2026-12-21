"use client";

import { Bot, CheckCircle2, CircleDashed, CircleDot, CircleSlash, MessagesSquare, RotateCcw, Send, SquarePen, Square, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Alert, Badge, Button, EmptyState, Panel, PanelBody, PanelHeader, SegmentedControl, SelectField, TextAreaField, TextField } from "@agentforge/ui/react";
import { MODEL_PROFILES } from "@/data/preview";
import { useOrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type { Effort, PermissionMode, Task, TaskStep } from "@/preview/types";
import { ConfirmDialog, DetailList, FilterSelect, NoResults, NotInOrg, PageHeader, ResultCount, SearchBox, Sim, Status, Time, Toolbar } from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { ListRow, Pager, TASK_ACTIVE, TaskRow, modelLabel, usePaged } from "./shared";

/* New task ---------------------------------------------------------------------------------- */

const MODES: readonly { value: PermissionMode; label: string; help: string }[] = [
  { value: "ask", label: "Ask", help: "Answers questions about the code. Reads only; changes nothing." },
  { value: "plan", label: "Plan", help: "Proposes a plan and waits for your approval before any edit." },
  { value: "edit", label: "Edit", help: "Edits files in an isolated branch; every edit is reviewable." },
  { value: "agent", label: "Agent", help: "Edits and runs tests on its own within the limits below. Merges and deployments still need approval." },
];

interface TaskDraft {
  projectId: string;
  repoId: string;
  branch: string;
  title: string;
  prompt: string;
  agentId: string;
  model: string;
  effort: Effort;
  permissionMode: PermissionMode;
}
type TaskErrors = Partial<Record<keyof TaskDraft, string>>;

export function validateTask(d: TaskDraft): TaskErrors {
  const e: TaskErrors = {};
  if (!d.projectId) e.projectId = "Choose a project.";
  if (d.title.trim().length < 5) e.title = d.title.trim() ? "The title needs at least 5 characters." : "Enter a short title.";
  else if (d.title.trim().length > 90) e.title = "The title can be at most 90 characters.";
  if (d.prompt.trim().length < 20) e.prompt = d.prompt.trim() ? "Describe the task in at least 20 characters so the plan has something to work from." : "Describe what you want done.";
  else if (d.prompt.length > 4000) e.prompt = "The description can be at most 4,000 characters.";
  if ((d.permissionMode === "edit" || d.permissionMode === "agent") && !d.repoId) e.repoId = "Edit and Agent modes need a connected repository.";
  return e;
}

export function TaskNew({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const search = useSearchParams();
  const orgSettings = ctx.org ? ctx.data.orgSettings[ctx.org.id] ?? {} : {};
  const projects = ctx.scoped.projects.filter((p) => p.status !== "archived");
  const initialProject = projects.find((p) => p.slug === search.get("project")) ?? null;
  const initialRepo = ctx.scoped.repositories.find((r) => r.id === search.get("repo") && r.connection === "connected") ?? null;
  const agents = ctx.data.agents;
  const [draft, setDraft] = useState<TaskDraft>(() => ({
    projectId: initialProject?.id ?? initialRepo?.projectId ?? "",
    repoId: initialRepo?.id ?? "",
    branch: search.get("branch") ?? initialRepo?.defaultBranch ?? "",
    title: "",
    prompt: "",
    agentId: "software-engineer",
    model: typeof orgSettings["models.default.profile"] === "string" ? (orgSettings["models.default.profile"] as string) : "anthropic-balanced",
    effort: (["low", "medium", "high"] as const).find((v) => v === orgSettings["models.default.effort"]) ?? "medium",
    permissionMode: "plan",
  }));
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const repos = ctx.scoped.repositories.filter((r) => r.projectId === draft.projectId);
  const repo = repos.find((r) => r.id === draft.repoId) ?? null;
  const errors = validateTask(draft);
  const count = Object.keys(errors).length;
  const show = (k: keyof TaskDraft) => (submitted ? errors[k] : undefined);
  const maxRuns = orgSettings["agents.maxConcurrentRuns"];
  const running = ctx.scoped.tasks.filter((t) => TASK_ACTIVE.has(t.status)).length;
  const atLimit = typeof maxRuns === "number" && maxRuns > 0 && running >= maxRuns;

  if (projects.length === 0) {
    return (
      <div className="stack">
        <PageHeader title="New task" entry={entryById(entryId)} />
        <Panel>
          <PanelBody>
            <EmptyState icon={<SquarePen size={22} />} title="Create a project first" actions={ctx.can("projects.create") ? <Link className="af-btn" data-variant="primary" href={ctx.href("projects/new")}>New project</Link> : undefined}>
              A task always belongs to a project, so the agent knows which repositories and limits apply.
            </EmptyState>
          </PanelBody>
        </Panel>
      </div>
    );
  }

  function set<K extends keyof TaskDraft>(k: K, v: TaskDraft[K]) {
    setDraft((prev) => {
      const next = { ...prev, [k]: v };
      if (k === "projectId") {
        const first = ctx.scoped.repositories.find((r) => r.projectId === v && r.connection === "connected");
        next.repoId = first?.id ?? "";
        next.branch = first?.defaultBranch ?? "";
      }
      if (k === "repoId") next.branch = ctx.scoped.repositories.find((r) => r.id === v)?.defaultBranch ?? "";
      return next;
    });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setSubmitted(true);
    if (count > 0) {
      queueMicrotask(() => summaryRef.current?.focus());
      return;
    }
    setPending(true);
    const task = store.createTask({ orgId: ctx.org!.id, projectId: draft.projectId, repoId: draft.repoId || null, branch: draft.branch || null, title: draft.title.trim(), prompt: draft.prompt.trim(), agentId: draft.agentId, model: draft.model, effort: draft.effort, permissionMode: draft.permissionMode });
    router.push(ctx.href(`tasks/${task.id}`));
  }

  const mode = MODES.find((m) => m.value === draft.permissionMode)!;
  return (
    <div className="stack" style={{ maxWidth: "52rem" }}>
      <PageHeader title="New task" lede="Describe the change. You choose how much the agent may do; it shows a plan before acting." entry={entryById(entryId)} />
      <Alert tone="info" title="Scripted preview">
        Starting a task here runs a short scripted sequence in this tab. No model is called, no repository is read and no command runs. The agent runtime arrives in Phase 6.
      </Alert>
      {atLimit ? (
        <Alert tone="warning" title="Concurrent run limit reached">
          {running} tasks are active and the organization allows {String(maxRuns)}. A new task would wait in the queue until one finishes.
        </Alert>
      ) : null}
      <form onSubmit={onSubmit} noValidate>
        <div className="stack">
          {submitted && count > 0 ? (
            <div ref={summaryRef} tabIndex={-1} className="outline-none">
              <Alert tone="danger" title={`Fix ${count} ${count === 1 ? "problem" : "problems"} to start the task`}>
                <ul className="error-summary">
                  {(Object.keys(errors) as (keyof TaskDraft)[]).map((k) => (
                    <li key={k}>
                      <a href={`#task-${k}`} onClick={(ev) => { ev.preventDefault(); document.getElementById(`task-${k}`)?.focus(); }}>{errors[k]}</a>
                    </li>
                  ))}
                </ul>
              </Alert>
            </div>
          ) : null}
          <Panel>
            <PanelHeader title="Where" description="The project and, for edits, the repository and branch." />
            <PanelBody>
              <div className="form-grid">
                <SelectField id="task-projectId" label="Project" value={draft.projectId} error={show("projectId")} onChange={(e) => set("projectId", e.target.value)}>
                  <option value="">Choose a project…</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </SelectField>
                <SelectField id="task-repoId" label="Repository" hint={draft.projectId && repos.length === 0 ? "This project has no repository yet." : "Only connected repositories can be used."} value={draft.repoId} error={show("repoId")} onChange={(e) => set("repoId", e.target.value)} disabled={!draft.projectId}>
                  <option value="">No repository (questions and plans only)</option>
                  {repos.map((r) => <option key={r.id} value={r.id} disabled={r.connection !== "connected"}>{r.fullName}{r.connection !== "connected" ? ` (${r.connection.replace("_", " ")})` : ""}</option>)}
                </SelectField>
                <SelectField id="task-branch" label="Base branch" value={draft.branch} onChange={(e) => set("branch", e.target.value)} disabled={!repo}>
                  {repo ? repo.branches.map((b) => <option key={b.name} value={b.name}>{b.name}</option>) : <option value="">Choose a repository first</option>}
                </SelectField>
              </div>
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="What" description="A short title and the full description." />
            <PanelBody>
              <div className="stack" style={{ gap: "1.25rem" }}>
                <TextField id="task-title" label="Title" hint="Shown in task history. 5 to 90 characters." value={draft.title} error={show("title")} autoComplete="off" onChange={(e) => set("title", e.target.value)} />
                <TextAreaField id="task-prompt" label="Description" hint={`What should change, and how you will know it worked. ${draft.prompt.length} of 4,000 characters.`} rows={6} value={draft.prompt} error={show("prompt")} onChange={(e) => set("prompt", e.target.value)} />
              </div>
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="How" description="Which agent, which model profile, and what it may do." />
            <PanelBody>
              <div className="stack" style={{ gap: "1.25rem" }}>
                <div className="form-grid">
                  <SelectField id="task-agentId" label="Agent" hint="Only the software engineer agent is in the first runtime." value={draft.agentId} onChange={(e) => set("agentId", e.target.value)}>
                    {agents.map((a) => <option key={a.id} value={a.id} disabled={a.availability !== "first_runtime"}>{a.name}{a.availability !== "first_runtime" ? ` (${a.phase})` : ""}</option>)}
                  </SelectField>
                  <SelectField id="task-model" label="Model profile" hint="Default from Settings → Models. Sample profiles only." value={draft.model} onChange={(e) => set("model", e.target.value)}>
                    {MODEL_PROFILES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </SelectField>
                </div>
                <div className="af-field">
                  <span className="af-label" id="effort-label">Effort</span>
                  <p className="af-hint">More effort spends more tokens and time on planning and verification.</p>
                  <SegmentedControl name="effort" legend="Effort" value={draft.effort} onChange={(v) => set("effort", v)} options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]} />
                </div>
                <div className="af-field">
                  <span className="af-label">Permission mode</span>
                  <SegmentedControl name="mode" legend="Permission mode" value={draft.permissionMode} onChange={(v) => set("permissionMode", v)} options={MODES} />
                  <p className="af-hint" aria-live="polite">{mode.help}</p>
                </div>
              </div>
            </PanelBody>
            <div className="form-actions">
              <Sim>Runs a scripted preview only</Sim>
              <span style={{ flex: 1 }} />
              <Link href={ctx.href("tasks")} className="af-btn" data-variant="ghost">Cancel</Link>
              <Button type="submit" variant="primary" pending={pending}>{pending ? "Starting…" : "Start task"}</Button>
            </div>
          </Panel>
        </div>
      </form>
    </div>
  );
}

/* Task history ------------------------------------------------------------------------------ */

const STATUS_FILTERS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "In progress" },
  { value: "awaiting_approval", label: "Awaiting approval" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "needs_attention", label: "Needs attention" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export function Tasks({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]["value"]>("all");
  const [project, setProject] = useState("all");
  const all = ctx.scoped.tasks;
  const rows = useMemo(
    () =>
      [...all]
        .filter((t) => (status === "all" ? true : status === "active" ? TASK_ACTIVE.has(t.status) : t.status === status))
        .filter((t) => project === "all" || t.projectId === project)
        .filter((t) => !query || `${t.id} ${t.title} ${t.prompt}`.toLowerCase().includes(query.toLowerCase()))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [all, status, project, query],
  );
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader
        title="Task history"
        lede="Every task in this organization, newest activity first."
        entry={entryById(entryId)}
        actions={ctx.can("tasks.create") ? <Link href={ctx.href("tasks/new")} className="af-btn" data-variant="primary"><SquarePen size={16} aria-hidden="true" /> New task</Link> : null}
      />
      {all.length === 0 ? (
        <Panel><PanelBody><EmptyState icon={<SquarePen size={22} />} title="No tasks yet" actions={ctx.can("tasks.create") ? <Link className="af-btn" data-variant="primary" href={ctx.href("tasks/new")}>Start a task</Link> : undefined}>Tasks appear here from the moment they are queued.</EmptyState></PanelBody></Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox label="Search tasks" value={query} onChange={setQuery} placeholder="ID, title or description" />
              <FilterSelect label="Status" value={status} onChange={setStatus} options={STATUS_FILTERS} />
              <FilterSelect label="Project" value={project} onChange={setProject} options={[{ value: "all", label: "All projects" }, ...ctx.scoped.projects.map((p) => ({ value: p.id, label: p.name }))]} />
            </Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="tasks" />
          </PanelBody>
          {rows.length === 0 ? <PanelBody><NoResults onClear={() => { setQuery(""); setStatus("all"); setProject("all"); }} /></PanelBody> : <ul className="row-list">{paged.rows.map((t) => <TaskRow key={t.id} task={t} />)}</ul>}
          <Pager {...paged} label="Tasks" />
        </Panel>
      )}
    </div>
  );
}

const STEP_ICON: Record<TaskStep["status"], typeof CheckCircle2> = { done: CheckCircle2, active: CircleDot, pending: CircleDashed, failed: XCircle, skipped: CircleSlash };

export function StepList({ steps }: { steps: readonly TaskStep[] }) {
  return (
    <ol className="step-list">
      {steps.map((s, i) => {
        const Icon = STEP_ICON[s.status];
        return (
          <li key={i} data-status={s.status}>
            <Icon size={16} aria-hidden="true" className="step-icon" />
            <span className="min-w-0">
              <span className="block">{s.label}</span>
              <span className="af-sr-only">: {s.status}</span>
              {s.detail ? <span className="block text-xs muted">{s.detail}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function TaskDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const task = ctx.scoped.tasks.find((t) => t.id === params.task);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [decision, setDecision] = useState<null | "approve" | "reject">(null);
  const [note, setNote] = useState("");
  if (!task) return <NotInOrg kind="Task" back="tasks" backLabel="Task history" />;
  const project = ctx.scoped.projects.find((p) => p.id === task.projectId);
  const repo = ctx.scoped.repositories.find((r) => r.id === task.repoId);
  const agent = ctx.data.agents.find((a) => a.id === task.agentId);
  const control = ctx.can("tasks.control");
  const active = TASK_ACTIVE.has(task.status);
  const retryable = task.status === "failed" || task.status === "cancelled" || task.status === "needs_attention";

  return (
    <div className="stack">
      <PageHeader
        title={<><span className="af-mono subtle">{task.id.toUpperCase()}</span> {task.title}</>}
        actions={
          <>
            <Link href={ctx.href(`conversations/${task.conversationId}`)} className="af-btn" data-variant="secondary"><MessagesSquare size={16} aria-hidden="true" /> Conversation</Link>
            {control && active ? <Button variant="danger" onClick={() => setConfirmCancel(true)}><Square size={16} aria-hidden="true" /> Cancel task</Button> : null}
            {control && retryable ? <Button variant="primary" onClick={() => store.retryTask(task.id)}><RotateCcw size={16} aria-hidden="true" /> Retry</Button> : null}
          </>
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={task.status} />
        <span>attempt {task.attempt}</span>
        <span>updated <Time iso={task.updatedAt} now={ctx.data.now} /></span>
        {task.createdInPreview ? <Sim>Created in preview · scripted</Sim> : <Sim>Fixture record</Sim>}
      </div>
      {task.status === "awaiting_approval" ? (
        <Alert
          tone="warning"
          title="Waiting for your approval"
          actions={
            control ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" size="sm" onClick={() => setDecision("approve")}>Approve plan</Button>
                <Button variant="secondary" size="sm" onClick={() => setDecision("reject")}>Reject</Button>
              </div>
            ) : (
              <span className="text-sm">Your role cannot approve plans.</span>
            )
          }
        >
          The agent stopped before writing anything. Read the plan in the output below, then decide.
        </Alert>
      ) : null}
      {task.status === "failed" ? <Alert tone="danger" title="The task failed">{task.output.at(-1)?.text ?? "See the output for the last step."}</Alert> : null}
      {task.status === "needs_attention" ? <Alert tone="warning" title="The task needs attention">{task.output.at(-1)?.text ?? "The agent stopped and asked for help."}</Alert> : null}
      <div className="split">
        <div className="stack">
          <Panel>
            <PanelHeader title="Progress" description={active ? "Updating live in this preview." : undefined} />
            <PanelBody>
              <div aria-live="polite"><StepList steps={task.steps} /></div>
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="Output" description="Tool calls and results, as the runtime reports them. No private model reasoning is shown." />
            {task.output.length === 0 ? (
              <PanelBody><p className="muted">No output yet.</p></PanelBody>
            ) : (
              <ol className="output-log" aria-label="Task output">
                {task.output.map((o, i) => (
                  <li key={i} data-kind={o.kind}>
                    <span className="output-kind">{o.kind}</span>
                    <span className="output-text">{o.text}</span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
        <div className="stack">
          <Panel>
            <PanelHeader title="Details" />
            <PanelBody>
              <DetailList
                items={[
                  { term: "Project", value: project ? <Link href={ctx.href(`projects/${project.slug}`)}>{project.name}</Link> : "Unknown" },
                  { term: "Repository", value: repo ? <Link className="af-mono" href={ctx.href(`repositories/${repo.id}`)}>{repo.fullName}</Link> : "None" },
                  { term: "Branch", value: task.branch ? <span className="af-mono">{task.branch}</span> : "None" },
                  { term: "Agent", value: agent ? <Link href={ctx.href(`agents/${agent.id}`)}>{agent.name}</Link> : task.agentId },
                  { term: "Model profile", value: modelLabel(task.model) },
                  { term: "Effort", value: task.effort },
                  { term: "Permission mode", value: MODES.find((m) => m.value === task.permissionMode)?.label },
                  { term: "Started by", value: ctx.userName(task.createdBy) },
                  { term: "Tokens (sample)", value: `${task.usage.inputTokens.toLocaleString("en")} in · ${task.usage.outputTokens.toLocaleString("en")} out` },
                ]}
              />
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="Results" />
            <ul className="row-list">
              {task.changeId ? <ListRow href={ctx.href(`changes/${task.changeId}`)} title={`Code change ${task.changeId.toUpperCase()}`} meta={<span>{ctx.scoped.changes.find((c) => c.id === task.changeId)?.files.length ?? 0} files</span>} /> : null}
              {task.testRunIds.map((id) => {
                const run = ctx.scoped.testRuns.find((r) => r.id === id);
                return <ListRow key={id} href={ctx.href(`tests/${id}`)} title={`Test run ${id.toUpperCase()}`} aside={run ? <Status value={run.status} /> : undefined} />;
              })}
              {task.evidenceIds.length ? (
                ctx.can("evidence.view") ? (
                  <ListRow href={ctx.href(`evidence?task=${task.id}`)} title={`Evidence records (${task.evidenceIds.length})`} meta={<span>Tool, Git and CI records linked to this task</span>} />
                ) : (
                  <li className="list-row"><span className="muted text-sm">{task.evidenceIds.length} evidence records exist; your role cannot view evidence.</span></li>
                )
              ) : null}
              {!task.changeId && task.testRunIds.length === 0 && task.evidenceIds.length === 0 ? <li className="list-row"><span className="muted text-sm">No changes, tests or evidence yet.</span></li> : null}
            </ul>
          </Panel>
        </div>
      </div>
      <ConfirmDialog open={confirmCancel} onClose={() => setConfirmCancel(false)} title={`Cancel ${task.id.toUpperCase()}?`} confirmLabel="Cancel task (simulated)" danger onConfirm={() => store.cancelTask(task.id)}>
        <p>The run stops at its next safe point. Work already done stays recorded; nothing is rolled back automatically.</p>
      </ConfirmDialog>
      <ConfirmDialog open={decision !== null} onClose={() => { setDecision(null); setNote(""); }} title={decision === "approve" ? "Approve this plan?" : "Reject this plan?"} confirmLabel={decision === "approve" ? "Approve (simulated)" : "Reject (simulated)"} danger={decision === "reject"} onConfirm={() => { store.decidePlan(task.id, decision === "approve", note.trim()); setNote(""); }}>
        <p>{decision === "approve" ? "Approval is bound to this plan. If the plan changes, it needs approval again." : "The task is cancelled. You can start a new one with a different description."}</p>
        <TextAreaField id="plan-note" label="Note (optional)" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </ConfirmDialog>
    </div>
  );
}

/* Conversations ----------------------------------------------------------------------------- */

export function Conversations({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const all = [...ctx.scoped.conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const rows = all.filter((c) => !query || `${c.title} ${c.messages.map((m) => m.body).join(" ")}`.toLowerCase().includes(query.toLowerCase()));
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader title="Conversations" lede="The messages between people and agents for each task." entry={entryById(entryId)} />
      {all.length === 0 ? (
        <Panel><PanelBody><EmptyState icon={<MessagesSquare size={22} />} title="No conversations yet">Every task opens a conversation. Start a task to see one here.</EmptyState></PanelBody></Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar><SearchBox label="Search conversations" value={query} onChange={setQuery} placeholder="Title or message text" /></Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="conversations" />
          </PanelBody>
          {rows.length === 0 ? <PanelBody><NoResults onClear={() => setQuery("")} /></PanelBody> : (
            <ul className="row-list">
              {paged.rows.map((c) => {
                const last = c.messages.at(-1);
                const task = ctx.scoped.tasks.find((t) => t.id === c.taskId);
                return (
                  <ListRow key={c.id} href={ctx.href(`conversations/${c.id}`)} title={c.title} aside={task ? <Status value={task.status} /> : undefined} meta={<><span>{c.messages.length} messages</span><span aria-hidden="true">·</span><span className="break-anywhere">{ctx.scoped.projects.find((p) => p.id === c.projectId)?.name}</span><span aria-hidden="true">·</span><Time iso={c.updatedAt} now={ctx.data.now} /></>}>
                    {last ? <span className="clamp-2 text-sm muted">{last.authorName}: {last.body}</span> : null}
                  </ListRow>
                );
              })}
            </ul>
          )}
          <Pager {...paged} label="Conversations" />
        </Panel>
      )}
    </div>
  );
}

export function ConversationDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const conversation = ctx.scoped.conversations.find((c) => c.id === params.conversation);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | undefined>();
  if (!conversation) return <NotInOrg kind="Conversation" back="conversations" backLabel="All conversations" />;
  const task: Task | undefined = ctx.scoped.tasks.find((t) => t.id === conversation.taskId);

  function onSend(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) {
      setError("Write a message first.");
      document.getElementById("message-body")?.focus();
      return;
    }
    store.postMessage(conversation!.id, body.trim());
    setBody("");
    setError(undefined);
  }

  return (
    <div className="stack" style={{ maxWidth: "56rem" }}>
      <PageHeader
        title={conversation.title}
        lede={<span className="break-anywhere">{ctx.scoped.projects.find((p) => p.id === conversation.projectId)?.name}</span>}
        actions={task ? <Link href={ctx.href(`tasks/${task.id}`)} className="af-btn" data-variant="secondary">Task {task.id.toUpperCase()} <Status value={task.status} /></Link> : null}
      />
      <ol className="thread" aria-label="Messages">
        {conversation.messages.map((m) => (
          <li key={m.id} className="message" data-author={m.author} data-kind={m.kind}>
            <div className="message-head">
              <span className="message-author">{m.author === "agent" ? <Bot size={14} aria-hidden="true" /> : null}{m.authorName}</span>
              {m.kind !== "text" ? <Badge tone={m.kind === "approval" ? "warning" : m.kind === "result" ? "success" : "info"}>{m.kind === "approval" ? "Needs approval" : m.kind === "plan" ? "Plan" : "Result"}</Badge> : null}
              <span className="text-xs subtle"><Time iso={m.at} now={ctx.data.now} /></span>
            </div>
            <p className="message-body">{m.body}</p>
            {m.links?.length ? (
              <ul className="message-links">
                {m.links.map((l) => <li key={l.href}><Link href={ctx.href(l.href.replace(/^\//, ""))}>{l.label}</Link></li>)}
              </ul>
            ) : null}
            {m.kind === "approval" && task?.status === "awaiting_approval" ? <Link className="text-sm" href={ctx.href(`tasks/${task.id}`)}>Decide on the task page</Link> : null}
          </li>
        ))}
      </ol>
      {ctx.can("tasks.create") ? (
        <form onSubmit={onSend} noValidate>
          <Panel>
            <PanelBody>
              <TextAreaField id="message-body" label="Message" hint="Kept in this preview only. No agent is connected, so nobody will answer." rows={3} value={body} error={error} onChange={(e) => { setBody(e.target.value); if (error) setError(undefined); }} />
            </PanelBody>
            <div className="form-actions">
              <Sim>Not sent anywhere</Sim>
              <span style={{ flex: 1 }} />
              <Button type="submit" variant="primary"><Send size={16} aria-hidden="true" /> Send</Button>
            </div>
          </Panel>
        </form>
      ) : (
        <p className="text-sm muted">Your role can read conversations but not post in them.</p>
      )}
    </div>
  );
}

/* Agents ------------------------------------------------------------------------------------ */

export function Agents({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  return (
    <div className="stack">
      <PageHeader title="Agents" lede="Each agent is a separate set of permissions, not just a prompt. Only one is part of the first runtime." entry={entryById(entryId)} />
      <div className="card-grid">
        {ctx.data.agents.map((a) => (
          <Link key={a.id} href={ctx.href(`agents/${a.id}`)} className="af-panel card-link">
            <span className="card-head">
              <Bot size={18} aria-hidden="true" />
              <span className="card-title">{a.name}</span>
            </span>
            <span className="text-sm muted">{a.summary}</span>
            <span className="meta-line">
              {a.availability === "first_runtime" ? <Badge tone="accent">First runtime · {a.phase}</Badge> : <Badge tone="neutral">Planned · {a.phase}</Badge>}
              <span>{ctx.scoped.tasks.filter((t) => t.agentId === a.id).length} tasks</span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function AgentDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const agent = ctx.data.agents.find((a) => a.id === params.agent);
  if (!agent) return <NotInOrg kind="Agent" back="agents" backLabel="All agents" />;
  const tasks = ctx.scoped.tasks.filter((t) => t.agentId === agent.id);
  return (
    <div className="stack">
      <PageHeader
        title={`${agent.name} agent`}
        lede={agent.summary}
        actions={agent.availability === "first_runtime" && ctx.can("tasks.create") ? <Link className="af-btn" data-variant="primary" href={ctx.href("tasks/new")}><SquarePen size={16} aria-hidden="true" /> Start a task</Link> : null}
      />
      {agent.availability !== "first_runtime" ? <Alert tone="info" title={`Planned for ${agent.phase}`}>This agent is described so you can see its boundaries. It cannot be selected for a task until it ships.</Alert> : null}
      <div className="split">
        <Panel>
          <PanelHeader title="What it does" />
          <PanelBody>
            <ul className="bullets">{agent.responsibilities.map((r) => <li key={r}>{r}</li>)}</ul>
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader title="Boundaries" />
          <PanelBody>
            <DetailList items={[{ term: "Authority", value: agent.authority }, { term: "Tools", value: agent.tools.join(", ") }, { term: "Default model profile", value: modelLabel(agent.defaultModel) }, { term: "Availability", value: agent.availability === "first_runtime" ? `First runtime (${agent.phase})` : `Planned (${agent.phase})` }]} />
          </PanelBody>
        </Panel>
      </div>
      <Panel>
        <PanelHeader title="Tasks by this agent" />
        {tasks.length ? <ul className="row-list">{tasks.map((t) => <TaskRow key={t.id} task={t} />)}</ul> : <PanelBody><p className="muted">No tasks in this organization use this agent.</p></PanelBody>}
      </Panel>
    </div>
  );
}
