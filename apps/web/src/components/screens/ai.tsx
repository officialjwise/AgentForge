"use client";

import {
  Bot,
  CheckCircle2,
  CircleDashed,
  CircleDot,
  CircleSlash,
  MessagesSquare,
  RotateCcw,
  Send,
  SquarePen,
  Square,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  TextAreaField,
} from "@agentforge/ui/react";
import { useOrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type { Task, TaskStep } from "@/preview/types";
import {
  ConfirmDialog,
  DetailList,
  FilterSelect,
  NoResults,
  NotInOrg,
  PageHeader,
  ResultCount,
  SearchBox,
  Sim,
  Status,
  Time,
  Toolbar,
} from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { MODES, TaskComposer } from "@/components/workspace/TaskComposer";
import { ListRow, Pager, TASK_ACTIVE, TaskRow, modelLabel, usePaged } from "./shared";

/* New task ---------------------------------------------------------------------------------- */

export function TaskNew() {
  const ctx = useOrgContext();
  const search = useSearchParams();
  const project = ctx.scoped.projects.find((p) => p.slug === search.get("project"));
  const repo = ctx.scoped.repositories.find(
    (r) => r.id === search.get("repo") && r.connection === "connected",
  );
  const initial = repo
    ? {
        projectId: repo.projectId,
        repoId: repo.id,
        branch: search.get("branch") ?? repo.defaultBranch,
      }
    : project
      ? { projectId: project.id }
      : undefined;
  const router = useRouter();
  const pathname = usePathname();
  const dropPrompt = () => {
    const next = new URLSearchParams(search.toString());
    next.delete("prompt");
    const q = next.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  };
  return (
    <div className="home">
      <div className="home-hero">
        <h1 id="new-task-title" className="page-title home-title">
          New task
        </h1>
        <p className="home-lede">
          Describe the change, by typing or speaking. You choose how much the agent may do; it shows
          a plan before acting.
        </p>
      </div>
      <TaskComposer
        initial={initial}
        autoFocus
        labelledBy="new-task-title"
        incomingPrompt={search.get("prompt")}
        onIncomingUsed={dropPrompt}
      />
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
        .filter((t) =>
          status === "all"
            ? true
            : status === "active"
              ? TASK_ACTIVE.has(t.status)
              : t.status === status,
        )
        .filter((t) => project === "all" || t.projectId === project)
        .filter(
          (t) =>
            !query || `${t.id} ${t.title} ${t.prompt}`.toLowerCase().includes(query.toLowerCase()),
        )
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
        actions={
          ctx.can("tasks.create") ? (
            <Link href={ctx.href("tasks/new")} className="af-btn" data-variant="primary">
              <SquarePen size={16} aria-hidden="true" /> New task
            </Link>
          ) : null
        }
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState
              icon={<SquarePen size={22} />}
              title="No tasks yet"
              actions={
                ctx.can("tasks.create") ? (
                  <Link className="af-btn" data-variant="primary" href={ctx.href("tasks/new")}>
                    Start a task
                  </Link>
                ) : undefined
              }
            >
              Tasks appear here from the moment they are queued.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox
                label="Search tasks"
                value={query}
                onChange={setQuery}
                placeholder="ID, title or description"
              />
              <FilterSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={STATUS_FILTERS}
              />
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
            <ResultCount shown={rows.length} total={all.length} noun="tasks" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setQuery("");
                  setStatus("all");
                  setProject("all");
                }}
              />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {paged.rows.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </ul>
          )}
          <Pager {...paged} label="Tasks" />
        </Panel>
      )}
    </div>
  );
}

const STEP_ICON: Record<TaskStep["status"], typeof CheckCircle2> = {
  done: CheckCircle2,
  active: CircleDot,
  pending: CircleDashed,
  failed: XCircle,
  skipped: CircleSlash,
};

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
  const retryable =
    task.status === "failed" || task.status === "cancelled" || task.status === "needs_attention";

  return (
    <div className="stack">
      <PageHeader
        title={
          <>
            <span className="af-mono subtle">{task.id.toUpperCase()}</span> {task.title}
          </>
        }
        actions={
          <>
            <Link
              href={ctx.href(`conversations/${task.conversationId}`)}
              className="af-btn"
              data-variant="secondary"
            >
              <MessagesSquare size={16} aria-hidden="true" /> Conversation
            </Link>
            {control && active ? (
              <Button variant="danger" onClick={() => setConfirmCancel(true)}>
                <Square size={16} aria-hidden="true" /> Cancel task
              </Button>
            ) : null}
            {control && retryable ? (
              <Button variant="primary" onClick={() => store.retryTask(task.id)}>
                <RotateCcw size={16} aria-hidden="true" /> Retry
              </Button>
            ) : null}
          </>
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={task.status} />
        <span>attempt {task.attempt}</span>
        <span>
          updated <Time iso={task.updatedAt} now={ctx.data.now} />
        </span>
        {task.createdInPreview ? (
          <Sim>Created in preview · scripted</Sim>
        ) : (
          <Sim>Sample record</Sim>
        )}
      </div>
      {task.status === "awaiting_approval" ? (
        <Alert
          tone="warning"
          title="Waiting for your approval"
          actions={
            control ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" size="sm" onClick={() => setDecision("approve")}>
                  Approve plan
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setDecision("reject")}>
                  Reject
                </Button>
              </div>
            ) : (
              <span className="text-sm">Your role cannot approve plans.</span>
            )
          }
        >
          The agent stopped before writing anything. Read the plan in the output below, then decide.
        </Alert>
      ) : null}
      {task.status === "failed" ? (
        <Alert tone="danger" title="The task failed">
          {task.output.at(-1)?.text ?? "See the output for the last step."}
        </Alert>
      ) : null}
      {task.status === "needs_attention" ? (
        <Alert tone="warning" title="The task needs attention">
          {task.output.at(-1)?.text ?? "The agent stopped and asked for help."}
        </Alert>
      ) : null}
      <div className="split">
        <div className="stack">
          <Panel>
            <PanelHeader
              title="Progress"
              description={active ? "Updating live in this preview." : undefined}
            />
            <PanelBody>
              <div aria-live="polite">
                <StepList steps={task.steps} />
              </div>
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader
              title="Output"
              description="Tool calls and results, as the runtime reports them. No private model reasoning is shown."
            />
            {task.output.length === 0 ? (
              <PanelBody>
                <p className="muted">No output yet.</p>
              </PanelBody>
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
                  {
                    term: "Project",
                    value: project ? (
                      <Link href={ctx.href(`projects/${project.slug}`)}>{project.name}</Link>
                    ) : (
                      "Unknown"
                    ),
                  },
                  {
                    term: "Repository",
                    value: repo ? (
                      <Link className="af-mono" href={ctx.href(`repositories/${repo.id}`)}>
                        {repo.fullName}
                      </Link>
                    ) : (
                      "None"
                    ),
                  },
                  {
                    term: "Branch",
                    value: task.branch ? <span className="af-mono">{task.branch}</span> : "None",
                  },
                  {
                    term: "Agent",
                    value: agent ? (
                      <Link href={ctx.href(`agents/${agent.id}`)}>{agent.name}</Link>
                    ) : (
                      task.agentId
                    ),
                  },
                  { term: "Model profile", value: modelLabel(task.model) },
                  { term: "Effort", value: task.effort },
                  {
                    term: "Permission mode",
                    value: MODES.find((m) => m.value === task.permissionMode)?.label,
                  },
                  { term: "Started by", value: ctx.userName(task.createdBy) },
                  {
                    term: "Tokens (sample)",
                    value: `${task.usage.inputTokens.toLocaleString("en")} in · ${task.usage.outputTokens.toLocaleString("en")} out`,
                  },
                ]}
              />
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="Results" />
            <ul className="row-list">
              {task.changeId ? (
                <ListRow
                  href={ctx.href(`changes/${task.changeId}`)}
                  title={`Code change ${task.changeId.toUpperCase()}`}
                  meta={
                    <span>
                      {ctx.scoped.changes.find((c) => c.id === task.changeId)?.files.length ?? 0}{" "}
                      files
                    </span>
                  }
                />
              ) : null}
              {task.testRunIds.map((id) => {
                const run = ctx.scoped.testRuns.find((r) => r.id === id);
                return (
                  <ListRow
                    key={id}
                    href={ctx.href(`tests/${id}`)}
                    title={`Test run ${id.toUpperCase()}`}
                    aside={run ? <Status value={run.status} /> : undefined}
                  />
                );
              })}
              {task.evidenceIds.length ? (
                ctx.can("evidence.view") ? (
                  <ListRow
                    href={ctx.href(`evidence?task=${task.id}`)}
                    title={`Evidence records (${task.evidenceIds.length})`}
                    meta={<span>Tool, Git and CI records linked to this task</span>}
                  />
                ) : (
                  <li className="list-row">
                    <span className="muted text-sm">
                      {task.evidenceIds.length} evidence records exist; your role cannot view
                      evidence.
                    </span>
                  </li>
                )
              ) : null}
              {!task.changeId && task.testRunIds.length === 0 && task.evidenceIds.length === 0 ? (
                <li className="list-row">
                  <span className="muted text-sm">No changes, tests or evidence yet.</span>
                </li>
              ) : null}
            </ul>
          </Panel>
        </div>
      </div>
      <ConfirmDialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title={`Cancel ${task.id.toUpperCase()}?`}
        confirmLabel="Cancel task (simulated)"
        danger
        onConfirm={() => store.cancelTask(task.id)}
      >
        <p>
          The run stops at its next safe point. Work already done stays recorded; nothing is rolled
          back automatically.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={decision !== null}
        onClose={() => {
          setDecision(null);
          setNote("");
        }}
        title={decision === "approve" ? "Approve this plan?" : "Reject this plan?"}
        confirmLabel={decision === "approve" ? "Approve (simulated)" : "Reject (simulated)"}
        danger={decision === "reject"}
        onConfirm={() => {
          store.decidePlan(task.id, decision === "approve", note.trim());
          setNote("");
        }}
      >
        <p>
          {decision === "approve"
            ? "Approval is bound to this plan. If the plan changes, it needs approval again."
            : "The task is cancelled. You can start a new one with a different description."}
        </p>
        <TextAreaField
          id="plan-note"
          label="Note (optional)"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}

/* Conversations ----------------------------------------------------------------------------- */

export function Conversations({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const all = [...ctx.scoped.conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const rows = all.filter(
    (c) =>
      !query ||
      `${c.title} ${c.messages.map((m) => m.body).join(" ")}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader
        title="Conversations"
        lede="The messages between people and agents for each task."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<MessagesSquare size={22} />} title="No conversations yet">
              Every task opens a conversation. Start a task to see one here.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox
                label="Search conversations"
                value={query}
                onChange={setQuery}
                placeholder="Title or message text"
              />
            </Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="conversations" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults onClear={() => setQuery("")} />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {paged.rows.map((c) => {
                const last = c.messages.at(-1);
                const task = ctx.scoped.tasks.find((t) => t.id === c.taskId);
                return (
                  <ListRow
                    key={c.id}
                    href={ctx.href(`conversations/${c.id}`)}
                    title={c.title}
                    aside={task ? <Status value={task.status} /> : undefined}
                    meta={
                      <>
                        <span>{c.messages.length} messages</span>
                        <span aria-hidden="true">·</span>
                        <span className="break-anywhere">
                          {ctx.scoped.projects.find((p) => p.id === c.projectId)?.name}
                        </span>
                        <span aria-hidden="true">·</span>
                        <Time iso={c.updatedAt} now={ctx.data.now} />
                      </>
                    }
                  >
                    {last ? (
                      <span className="clamp-2 text-sm muted">
                        {last.authorName}: {last.body}
                      </span>
                    ) : null}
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
  if (!conversation)
    return <NotInOrg kind="Conversation" back="conversations" backLabel="All conversations" />;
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
        lede={
          <span className="break-anywhere">
            {ctx.scoped.projects.find((p) => p.id === conversation.projectId)?.name}
          </span>
        }
        actions={
          task ? (
            <Link href={ctx.href(`tasks/${task.id}`)} className="af-btn" data-variant="secondary">
              Task {task.id.toUpperCase()} <Status value={task.status} />
            </Link>
          ) : null
        }
      />
      <ol className="thread" aria-label="Messages">
        {conversation.messages.map((m) => (
          <li key={m.id} className="message" data-author={m.author} data-kind={m.kind}>
            <div className="message-head">
              <span className="message-author">
                {m.author === "agent" ? <Bot size={14} aria-hidden="true" /> : null}
                {m.authorName}
              </span>
              {m.kind !== "text" ? (
                <Badge
                  tone={
                    m.kind === "approval" ? "warning" : m.kind === "result" ? "success" : "info"
                  }
                >
                  {m.kind === "approval" ? "Needs approval" : m.kind === "plan" ? "Plan" : "Result"}
                </Badge>
              ) : null}
              <span className="text-xs subtle">
                <Time iso={m.at} now={ctx.data.now} />
              </span>
            </div>
            <p className="message-body">{m.body}</p>
            {m.links?.length ? (
              <ul className="message-links">
                {m.links.map((l) => (
                  <li key={l.href}>
                    <Link href={ctx.href(l.href.replace(/^\//, ""))}>{l.label}</Link>
                  </li>
                ))}
              </ul>
            ) : null}
            {m.kind === "approval" && task?.status === "awaiting_approval" ? (
              <Link className="text-sm" href={ctx.href(`tasks/${task.id}`)}>
                Decide on the task page
              </Link>
            ) : null}
          </li>
        ))}
      </ol>
      {ctx.can("tasks.create") ? (
        <form onSubmit={onSend} noValidate>
          <Panel>
            <PanelBody>
              <TextAreaField
                id="message-body"
                label="Message"
                hint="Kept in this preview only. No agent is connected, so nobody will answer."
                rows={3}
                value={body}
                error={error}
                onChange={(e) => {
                  setBody(e.target.value);
                  if (error) setError(undefined);
                }}
              />
            </PanelBody>
            <div className="form-actions">
              <Sim>Not sent anywhere</Sim>
              <span style={{ flex: 1 }} />
              <Button type="submit" variant="primary">
                <Send size={16} aria-hidden="true" /> Send
              </Button>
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
      <PageHeader
        title="Agents"
        lede="Each agent is a separate set of permissions, not just a prompt. Only one is part of the first runtime."
        entry={entryById(entryId)}
      />
      <div className="card-grid">
        {ctx.data.agents.map((a) => (
          <Link key={a.id} href={ctx.href(`agents/${a.id}`)} className="af-panel card-link">
            <span className="card-head">
              <Bot size={18} aria-hidden="true" />
              <span className="card-title">{a.name}</span>
            </span>
            <span className="text-sm muted">{a.summary}</span>
            <span className="meta-line">
              {a.availability === "first_runtime" ? (
                <Badge tone="accent">Available first</Badge>
              ) : (
                <Badge tone="neutral">Planned</Badge>
              )}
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
        actions={
          agent.availability === "first_runtime" && ctx.can("tasks.create") ? (
            <Link className="af-btn" data-variant="primary" href={ctx.href("tasks/new")}>
              <SquarePen size={16} aria-hidden="true" /> Start a task
            </Link>
          ) : null
        }
      />
      {agent.availability !== "first_runtime" ? (
        <Alert tone="info" title="Planned">
          This agent is described so you can see its boundaries. It cannot be selected for a task
          until it ships.
        </Alert>
      ) : null}
      <div className="split">
        <Panel>
          <PanelHeader title="What it does" />
          <PanelBody>
            <ul className="bullets">
              {agent.responsibilities.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader title="Boundaries" />
          <PanelBody>
            <DetailList
              items={[
                { term: "Authority", value: agent.authority },
                { term: "Tools", value: agent.tools.join(", ") },
                { term: "Default model profile", value: modelLabel(agent.defaultModel) },
                {
                  term: "Availability",
                  value:
                    agent.availability === "first_runtime"
                      ? "Available with the first agent runtime"
                      : "Planned for a later release",
                },
              ]}
            />
          </PanelBody>
        </Panel>
      </div>
      <Panel>
        <PanelHeader title="Tasks by this agent" />
        {tasks.length ? (
          <ul className="row-list">
            {tasks.map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </ul>
        ) : (
          <PanelBody>
            <p className="muted">No tasks in this organization use this agent.</p>
          </PanelBody>
        )}
      </Panel>
    </div>
  );
}
