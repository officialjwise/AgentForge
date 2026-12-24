"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  loadNewAccountSeed,
  loadPreviewSeed,
  OWN_ORG_SLUG,
  PERSONAL_ORG_ID,
  PERSONAL_ORG_SLUG,
  SAMPLE_ORG_SLUG,
  settingRegistry,
} from "@/data/preview";
import { evaluateChange, type SettingValue } from "@/lib/settings";
import { pluginStore } from "./plugins";
import type {
  ApiKey,
  Conversation,
  Effort,
  PermissionMode,
  PlanId,
  PreviewData,
  PreviewRole,
  Project,
  Task,
  TaskStep,
} from "./types";

/**
 * The preview store: one in-memory copy of the synthetic world per browser tab. Every simulated
 * action changes this copy, so a change shows up in every related view (a new task appears in the
 * history, the project and the conversation list). Nothing here is persisted: a reload or "Reset
 * sample data" returns to the seed. The only browser storage the preview uses is the four personal
 * display preferences (src/lib/prefs.ts). No credential, tenant data or authorization decision is
 * ever stored.
 */

export interface PreviewSession {
  signedIn: boolean;
  /** Preview role (a fixture control, not authorization). */
  role: PreviewRole;
  /** The organization last opened, used by account pages and sign-in. */
  lastOrgSlug: string;
  endReason: "signed-out" | "expired" | null;
  /**
   * When a second factor was last confirmed in this tab (milliseconds, this device's clock), or null.
   * Simulated: the product learns it from the identity provider's token, never from the browser.
   */
  secondFactorAt: number | null;
  /** When the person last signed in again for a step-up with reason `sign_in_again` (simulated). */
  signedInAgainAt: number | null;
  /** Preview simulation for state S10: the plan has no room for another project or case. */
  planFull: boolean;
}

export interface Notice {
  id: number;
  text: string;
  tone: "info" | "success" | "warning";
}

/** A sidebar item: `project:<slug>`, `task:<id>` or `conversation:<id>`. Always read with the organization it belongs to. */
export type ItemRef = `${"project" | "task" | "conversation"}:${string}`;

/** The task composer's unsaved draft. Kept per organization so a draft never follows you into another one. */
export interface ComposerDraft {
  prompt: string;
  projectId: string;
  repoId: string;
  branch: string;
  agentId: string;
  model: string;
  effort: Effort;
  permissionMode: PermissionMode;
  /** Whether the optional fields were revealed. */
  expanded: boolean;
}

/** Per-person interface state of this tab: pins, recents, drafts and personal setting values. */
export interface PreviewUi {
  pins: Record<string, ItemRef[]>;
  recents: Record<string, ItemRef[]>;
  drafts: Record<string, ComposerDraft>;
  /** Personal values of account-scope settings (simulated in this tab; the 3A API keeps them in the product). */
  userSettings: Record<string, SettingValue>;
}

export interface PreviewState {
  /** Whether the sample organizations are loaded. Off by default: the preview opens as a new account. */
  sample: boolean;
  /**
   * False until the browser has applied the device's stored choices (sample data). The server
   * renders before that, so a page that depends on them waits instead of flashing "not found".
   */
  hydrated: boolean;
  data: PreviewData;
  session: PreviewSession;
  ui: PreviewUi;
  notice: Notice | null;
  counter: number;
}

const INITIAL_SESSION: PreviewSession = {
  signedIn: true,
  role: "owner",
  lastOrgSlug: OWN_ORG_SLUG,
  endReason: null,
  secondFactorAt: null,
  signedInAgainAt: null,
  planFull: false,
};

/** How recent a second factor must be for the actions whose rule says `mfa_fresh_15m`. */
export const STEP_UP_MAX_AGE_MS = 15 * 60_000;

/** Device-level switch for the sample organizations (preview only). */
export const SAMPLE_STORAGE_KEY = "af-web-preview-sample";

export function readSampleChoice(): boolean {
  try {
    return localStorage.getItem(SAMPLE_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

const RECENT_LIMIT = 6;

function initialUi(sample: boolean): PreviewUi {
  if (!sample) return { pins: {}, recents: {}, drafts: {}, userSettings: {} };
  return {
    pins: { "org-northwind": ["project:inventory-sync"] },
    recents: {
      "org-northwind": ["task:t-142", "conversation:c-139", "project:billing-portal", "task:t-145"],
      "org-harbor": ["project:booking-service"],
      "org-orbit": ["project:fleet-tracker"],
    },
    drafts: {},
    userSettings: {},
  };
}

function initialState(sample = false): PreviewState {
  return {
    sample,
    hydrated: false,
    data: sample ? loadPreviewSeed() : loadNewAccountSeed(),
    session: { ...INITIAL_SESSION, lastOrgSlug: sample ? SAMPLE_ORG_SLUG : OWN_ORG_SLUG },
    ui: initialUi(sample),
    notice: null,
    counter: 0,
  };
}

type Listener = () => void;

export class PreviewStore {
  private state: PreviewState;
  /** The state this store started with, which is what the server rendered (see `getServerSnapshot`). */
  private readonly initial: PreviewState;
  private listeners = new Set<Listener>();
  private timers = new Map<string, ReturnType<typeof setTimeout>[]>();
  /**
   * An invitation token read from a link fragment. Memory only, never browser storage: it survives
   * the in-app sign-in round trip the way the server's pending invitation will (3D-4), and is
   * dropped on sign-out and once the invitation is answered. `undefined` until a link was read.
   */
  private heldInvitation: string | null | undefined = undefined;

  /** A new account by default; `sample` starts from the sample organizations (tests and review). */
  constructor(options: { sample?: boolean } = {}) {
    this.state = initialState(options.sample ?? false);
    this.initial = this.state;
  }

  get = (): PreviewState => this.state;

  /**
   * What a hydrating component must render: the starting state, never the device's stored choices.
   * A Suspense boundary can hydrate after PreviewProvider's effect has applied "sample on"; reading
   * `get` there would differ from the server HTML. React renders this first, then the current state.
   */
  getServerSnapshot = (): PreviewState => this.initial;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(next: PreviewState): void {
    this.state = next;
    this.listeners.forEach((l) => l());
  }

  /** Applies a change to a private copy of the data, then publishes it. */
  private mutate(fn: (draft: PreviewData) => void, notice?: Omit<Notice, "id">): void {
    const draft = structuredClone(this.state.data);
    fn(draft);
    const counter = this.state.counter + 1;
    this.emit({
      ...this.state,
      data: draft,
      counter,
      notice: notice ? { ...notice, id: counter } : this.state.notice,
    });
  }

  private nextId(prefix: string): string {
    return `${prefix}-p${this.state.counter + 1}`;
  }

  markHydrated(): void {
    if (!this.state.hydrated) this.emit({ ...this.state, hydrated: true });
  }

  notify(text: string, tone: Notice["tone"] = "info"): void {
    const counter = this.state.counter + 1;
    this.emit({ ...this.state, counter, notice: { id: counter, text, tone } });
  }
  dismissNotice(): void {
    this.emit({ ...this.state, notice: null });
  }

  /* Sidebar, drafts and personal values ---------------------------------------------------- */

  private setUi(fn: (ui: PreviewUi) => PreviewUi, notice?: Omit<Notice, "id">): void {
    const counter = this.state.counter + 1;
    this.emit({
      ...this.state,
      ui: fn(this.state.ui),
      counter,
      notice: notice ? { ...notice, id: counter } : this.state.notice,
    });
  }

  togglePin(orgId: string, ref: ItemRef, label: string): void {
    const pinned = (this.state.ui.pins[orgId] ?? []).includes(ref);
    this.setUi(
      (ui) => ({
        ...ui,
        pins: {
          ...ui.pins,
          [orgId]: pinned
            ? (ui.pins[orgId] ?? []).filter((r) => r !== ref)
            : [ref, ...(ui.pins[orgId] ?? [])],
        },
      }),
      { text: pinned ? `Unpinned ${label}.` : `Pinned ${label}.`, tone: "info" },
    );
  }

  /** Records a visit to a project, task or conversation for the Recent list. */
  visit(orgId: string, ref: ItemRef): void {
    const list = this.state.ui.recents[orgId] ?? [];
    if (list[0] === ref) return;
    this.setUi((ui) => ({
      ...ui,
      recents: {
        ...ui.recents,
        [orgId]: [ref, ...list.filter((r) => r !== ref)].slice(0, RECENT_LIMIT),
      },
    }));
  }

  saveDraft(orgId: string, draft: ComposerDraft | null): void {
    this.setUi((ui) => {
      const drafts = { ...ui.drafts };
      if (draft) drafts[orgId] = draft;
      else delete drafts[orgId];
      return { ...ui, drafts };
    });
  }

  /** Writes or clears a personal (account-scope) setting value, after the same checks the server will make. */
  writeUserSetting(
    key: string,
    value: SettingValue | null,
    role: PreviewRole,
  ): { ok: true } | { ok: false; message: string; code: string } {
    const def = settingRegistry.find((s) => s.key === key);
    if (!def) return { ok: false, code: "unknown_key", message: "Unknown setting." };
    if (value !== null) {
      const result = evaluateChange({
        def,
        role,
        scope: "user",
        value,
        currentValue: this.state.ui.userSettings[key] ?? def.default,
        expectedRevision: 0,
        currentRevision: 0,
      });
      if (!result.ok) return { ok: false, code: result.code, message: result.message };
    }
    this.setUi((ui) => {
      const userSettings = { ...ui.userSettings };
      if (value === null) delete userSettings[key];
      else userSettings[key] = value;
      return { ...ui, userSettings };
    });
    return { ok: true };
  }

  /* Session -------------------------------------------------------------------------------- */

  setRole(role: PreviewRole): void {
    if (this.state.session.role === role) return;
    this.emit({ ...this.state, session: { ...this.state.session, role } });
  }
  setLastOrg(slug: string): void {
    if (this.state.session.lastOrgSlug === slug) return;
    this.emit({ ...this.state, session: { ...this.state.session, lastOrgSlug: slug } });
  }
  signIn(): void {
    this.emit({
      ...this.state,
      session: { ...this.state.session, signedIn: true, endReason: null },
    });
  }
  /**
   * The step-up (state S1), simulated: in the product the identity provider asks for the second
   * factor (`GET /api/v1/auth/login?acr=mfa`) and the request is then sent again with the same
   * Idempotency-Key. Here nothing is sent anywhere; the tab only remembers the time.
   */
  confirmSecondFactor(now = Date.now()): void {
    this.emit({
      ...this.state,
      session: { ...this.state.session, secondFactorAt: now },
      notice: {
        id: this.state.counter + 1,
        text: "Second factor confirmed in this preview (simulated). Nothing was sent to an identity provider.",
        tone: "info",
      },
      counter: this.state.counter + 1,
    });
  }
  /** The `sign_in_again` step-up, simulated as the second factor is. */
  confirmSignInAgain(now = Date.now()): void {
    this.emit({
      ...this.state,
      session: { ...this.state.session, signedInAgainAt: now },
      notice: {
        id: this.state.counter + 1,
        text: "Signed in again in this preview (simulated). Nothing was sent to an identity provider.",
        tone: "info",
      },
      counter: this.state.counter + 1,
    });
  }
  /** The API does not publish the age it accepts for `sign_in_again`; the preview uses 15 minutes. */
  signInFresh(now = Date.now()): boolean {
    const at = this.state.session.signedInAgainAt;
    return at !== null && at <= now && now - at <= STEP_UP_MAX_AGE_MS;
  }
  secondFactorFresh(now = Date.now()): boolean {
    const at = this.state.session.secondFactorAt;
    return at !== null && at <= now && now - at <= STEP_UP_MAX_AGE_MS;
  }
  /** Sign out clears every transient change and the preview role. Display preferences stay (they are per device). */
  holdInvitationToken(token: string | null): void {
    if (this.heldInvitation === token) return;
    this.heldInvitation = token;
    this.listeners.forEach((l) => l());
  }

  heldInvitationToken = (): string | null | undefined => this.heldInvitation;

  signOut(reason: "signed-out" | "expired" = "signed-out"): void {
    this.clearAllTimers();
    this.heldInvitation = null;
    const fresh = { ...initialState(this.state.sample), hydrated: this.state.hydrated };
    this.emit({ ...fresh, session: { ...fresh.session, signedIn: false, endReason: reason } });
  }
  /**
   * Switches the sample organizations on or off and starts from that dataset. `remember` stores the
   * choice on this device; the provider applies a stored choice after the first render.
   */
  setSampleData(on: boolean, remember = true): void {
    if (remember) {
      try {
        if (on) localStorage.setItem(SAMPLE_STORAGE_KEY, "on");
        else localStorage.removeItem(SAMPLE_STORAGE_KEY);
      } catch {
        // Storage may be unavailable; the switch still applies to this tab.
      }
    }
    if (on === this.state.sample) return;
    this.clearAllTimers();
    pluginStore().resetAll();
    const fresh = { ...initialState(on), hydrated: this.state.hydrated };
    const counter = this.state.counter + 1;
    this.emit({
      ...fresh,
      session: {
        ...fresh.session,
        signedIn: this.state.session.signedIn,
        role: this.state.session.role,
      },
      counter,
      notice: remember
        ? {
            id: counter,
            text: on
              ? "Sample data is on: sample organizations were added."
              : "Sample data is off: the preview is a new account again.",
            tone: "info",
          }
        : null,
    });
  }

  resetData(): void {
    this.clearAllTimers();
    pluginStore().resetAll();
    const session = this.state.session;
    const fresh = { ...initialState(this.state.sample), hydrated: this.state.hydrated };
    // Drafts are yours, not sample data: a reset keeps them.
    fresh.ui.drafts = this.state.ui.drafts;
    this.emit({
      ...fresh,
      session,
      counter: this.state.counter + 1,
      notice: {
        id: this.state.counter + 1,
        text: "Sample data reset to its starting state.",
        tone: "info",
      },
    });
  }

  /* Workspace ------------------------------------------------------------------------------ */

  createProject(
    orgId: string,
    input: { name: string; slug: string; description: string; visibility: Project["visibility"] },
  ): Project {
    const now = this.state.data.now;
    const project: Project = {
      id: this.nextId("p"),
      orgId,
      slug: input.slug,
      name: input.name.trim(),
      description: input.description.trim(),
      status: "active",
      visibility: input.visibility,
      ownerId: this.state.data.currentUserId,
      createdAt: now,
      updatedAt: now,
    };
    this.mutate(
      (d) => {
        d.projects.unshift(project);
        d.activity.unshift({
          id: this.nextId("act"),
          orgId,
          at: now,
          actor: "You",
          kind: "project",
          summary: `created ${project.name} (simulated)`,
          href: `/projects/${project.slug}`,
          projectId: project.id,
        });
      },
      {
        text: `Created ${project.name} in this preview only. No backend was called.`,
        tone: "success",
      },
    );
    return project;
  }

  setRepoConnection(repoId: string, connection: "connected" | "not_connected"): void {
    this.mutate(
      (d) => {
        const repo = d.repositories.find((r) => r.id === repoId);
        if (!repo) return;
        repo.connection = connection;
        repo.connectionDetail =
          connection === "connected"
            ? "Connected in this preview (simulated). No GitHub call was made."
            : "Disconnected in this preview (simulated). Agents cannot use it until it is reconnected.";
        if (connection === "connected") repo.lastSyncAt = d.now;
      },
      {
        text:
          connection === "connected"
            ? "Repository connected (simulated)."
            : "Repository disconnected (simulated).",
        tone: "info",
      },
    );
  }

  /**
   * Attaches a repository to a project after the person chose it (created at the provider or
   * connected from the authorized list). `pending` means the repository exists but its connection
   * is not confirmed yet. Simulated: no provider call is made.
   */
  attachRepository(
    orgId: string,
    projectId: string,
    input: {
      fullName: string;
      defaultBranch: string;
      branches: string[];
      connection: "connected" | "pending";
    },
  ): string {
    const id = this.nextId("repo");
    this.mutate(
      (d) => {
        d.repositories.push({
          id,
          orgId,
          projectId,
          fullName: input.fullName,
          provider: "github",
          language: "Unknown",
          defaultBranch: input.defaultBranch,
          branches: input.branches.map((name) => ({
            name,
            headSha: "0000000",
            updatedAt: d.now,
            ahead: 0,
            behind: 0,
            protected: name === input.defaultBranch,
          })),
          connection: input.connection,
          connectionDetail:
            input.connection === "connected"
              ? "Connected in this preview (simulated). No GitHub call was made."
              : "Created, but the connection is not confirmed yet (simulated). Agents cannot use it until it is.",
          lastSyncAt: input.connection === "connected" ? d.now : null,
        });
      },
      {
        text:
          input.connection === "connected"
            ? `${input.fullName} is connected (simulated).`
            : `${input.fullName} was created; its connection is pending (simulated).`,
        tone: input.connection === "connected" ? "success" : "warning",
      },
    );
    return id;
  }

  /* Tasks ---------------------------------------------------------------------------------- */

  createTask(input: {
    orgId: string;
    projectId: string;
    repoId: string | null;
    branch: string | null;
    title: string;
    prompt: string;
    agentId: string;
    model: string;
    effort: Effort;
    permissionMode: PermissionMode;
  }): Task {
    const now = this.state.data.now;
    const id = this.nextId("t");
    const conversationId = this.nextId("c");
    const task: Task = {
      ...input,
      id,
      conversationId,
      status: "queued",
      createdBy: this.state.data.currentUserId,
      createdAt: now,
      updatedAt: now,
      attempt: 1,
      steps: SIM_STEPS.map((label) => ({ label, status: "pending" })),
      output: [],
      changeId: null,
      testRunIds: [],
      evidenceIds: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      createdInPreview: true,
    };
    const conversation: Conversation = {
      id: conversationId,
      orgId: input.orgId,
      projectId: input.projectId,
      taskId: id,
      title: input.title,
      updatedAt: now,
      messages: [
        { id: "m1", author: "user", authorName: "You", at: now, kind: "text", body: input.prompt },
        {
          id: "m2",
          author: "system",
          authorName: "AgentForge preview",
          at: now,
          kind: "text",
          body: "This is a scripted preview. No model is called and no command runs; the steps below only show how progress will appear.",
        },
      ],
    };
    this.mutate(
      (d) => {
        d.tasks.unshift(task);
        d.conversations.unshift(conversation);
        d.activity.unshift({
          id: this.nextId("act"),
          orgId: input.orgId,
          at: now,
          actor: "You",
          kind: "task",
          summary: `started task ${id.toUpperCase()}: ${input.title} (simulated)`,
          href: `/tasks/${id}`,
          projectId: input.projectId,
        });
      },
      {
        text: `Task ${id.toUpperCase()} created. It runs a scripted preview only.`,
        tone: "success",
      },
    );
    this.saveDraft(input.orgId, null);
    this.visit(input.orgId, `task:${id}`);
    this.runScripted(id);
    return task;
  }

  private runScripted(taskId: string): void {
    this.clearTimers(taskId);
    const plan: { status: Task["status"]; step: number; line?: string }[] = [
      {
        status: "planning",
        step: 0,
        line: "Simulated: queued, then picked up by a preview runner.",
      },
      {
        status: "running",
        step: 1,
        line: "Simulated plan: inspect the repository, propose edits, run tests.",
      },
      { status: "verifying", step: 2, line: "Simulated work step. No file was read or changed." },
      {
        status: "completed",
        step: 3,
        line: "Preview run finished. No agent ran, so there are no changes, tests or evidence for this task.",
      },
    ];
    const handles = plan.map((p, i) =>
      setTimeout(
        () => {
          this.mutate((d) => {
            const t = d.tasks.find((x) => x.id === taskId);
            if (!t || t.status === "cancelled") return;
            t.status = p.status;
            t.updatedAt = d.now;
            t.steps = t.steps.map((s, si): TaskStep => ({
              ...s,
              status:
                si < p.step
                  ? "done"
                  : si === p.step
                    ? p.status === "completed"
                      ? "done"
                      : "active"
                    : "pending",
            }));
            if (p.status === "completed") t.steps = t.steps.map((s) => ({ ...s, status: "done" }));
            if (p.line)
              t.output.push({
                at: d.now,
                kind: p.status === "completed" ? "result" : "note",
                text: p.line,
              });
            if (p.status === "completed") {
              const c = d.conversations.find((x) => x.id === t.conversationId);
              c?.messages.push({
                id: `m${c.messages.length + 1}`,
                author: "system",
                authorName: "AgentForge preview",
                at: d.now,
                kind: "result",
                body: "Scripted preview finished. Nothing was executed, so there is nothing to review.",
              });
            }
          });
        },
        900 * (i + 1),
      ),
    );
    this.timers.set(taskId, handles);
  }

  private clearTimers(taskId: string): void {
    this.timers.get(taskId)?.forEach(clearTimeout);
    this.timers.delete(taskId);
  }
  private clearAllTimers(): void {
    for (const id of this.timers.keys()) this.clearTimers(id);
  }

  cancelTask(taskId: string): void {
    this.clearTimers(taskId);
    this.mutate(
      (d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        t.status = "cancelled";
        t.updatedAt = d.now;
        t.steps = t.steps.map((s) =>
          s.status === "done"
            ? s
            : { ...s, status: "skipped", detail: s.status === "active" ? "Cancelled" : s.detail },
        );
        t.output.push({
          at: d.now,
          kind: "note",
          text: "Cancelled in the preview (simulated). A real cancellation stops the run and records what had already happened.",
        });
      },
      { text: `Task ${taskId.toUpperCase()} cancelled (simulated).`, tone: "warning" },
    );
  }

  retryTask(taskId: string): void {
    this.mutate(
      (d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        t.attempt += 1;
        t.status = "queued";
        t.updatedAt = d.now;
        t.steps = SIM_STEPS.map((label) => ({ label, status: "pending" }));
        t.output.push({
          at: d.now,
          kind: "note",
          text: `Attempt ${t.attempt} queued (simulated). A retry never repeats a completed side effect blindly.`,
        });
      },
      { text: `Retry queued as attempt for ${taskId.toUpperCase()} (simulated).`, tone: "info" },
    );
    this.runScripted(taskId);
  }

  /** A plan approval or rejection. Approval records the decision; the preview never continues the run. */
  decidePlan(taskId: string, approve: boolean, note: string): void {
    this.mutate(
      (d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t || t.status !== "awaiting_approval") return;
        t.updatedAt = d.now;
        t.status = approve ? "running" : "cancelled";
        t.steps = t.steps.map((s) =>
          s.status === "active"
            ? {
                ...s,
                status: approve ? "done" : "skipped",
                detail: approve ? "Approved by you (simulated)" : "Rejected by you (simulated)",
              }
            : s,
        );
        if (approve)
          t.steps.push({
            label: "Write the approved draft",
            status: "active",
            detail: "Preview stops here: no agent is connected",
          });
        t.output.push({
          at: d.now,
          kind: "note",
          text: approve
            ? `Plan approved in the preview${note ? `: ${note}` : ""}. Nothing was written.`
            : `Plan rejected in the preview${note ? `: ${note}` : ""}.`,
        });
        const c = d.conversations.find((x) => x.id === t.conversationId);
        c?.messages.push({
          id: `m${c.messages.length + 1}`,
          author: "user",
          authorName: "You",
          at: d.now,
          kind: "text",
          body: approve
            ? `Approved the plan.${note ? ` ${note}` : ""}`
            : `Rejected the plan.${note ? ` ${note}` : ""}`,
        });
      },
      {
        text: approve
          ? "Plan approval recorded (simulated). No agent continues in the preview."
          : "Plan rejected (simulated). The task is cancelled.",
        tone: approve ? "success" : "warning",
      },
    );
  }

  postMessage(conversationId: string, body: string): void {
    this.mutate((d) => {
      const c = d.conversations.find((x) => x.id === conversationId);
      if (!c) return;
      c.messages.push({
        id: `m${c.messages.length + 1}`,
        author: "user",
        authorName: "You",
        at: d.now,
        kind: "text",
        body,
      });
      c.messages.push({
        id: `m${c.messages.length + 1}`,
        author: "system",
        authorName: "AgentForge preview",
        at: d.now,
        kind: "text",
        body: "Message kept in this preview only. No agent is connected, so nobody will answer.",
      });
      c.updatedAt = d.now;
    });
  }

  /* Development ---------------------------------------------------------------------------- */

  decideReview(reviewId: string, decision: "approved" | "changes_requested", note: string): void {
    this.mutate(
      (d) => {
        const r = d.reviews.find((x) => x.id === reviewId);
        if (!r) return;
        r.status = decision;
        r.decisions.push({ by: "You", decision, at: d.now, note, simulated: true });
        const change = d.changes.find((c) => c.id === r.changeId);
        d.activity.unshift({
          id: this.nextId("act"),
          orgId: r.orgId,
          at: d.now,
          actor: "You",
          kind: "review",
          summary: `${decision === "approved" ? "approved" : "requested changes on"} ${r.changeId.toUpperCase()} (simulated)`,
          href: `/reviews/${r.id}`,
          projectId: change?.projectId ?? null,
        });
      },
      {
        text:
          decision === "approved"
            ? "Approval recorded in the preview. Nothing was merged."
            : "Change request recorded in the preview.",
        tone: "success",
      },
    );
  }

  addReviewComment(reviewId: string, body: string, path?: string, line?: number): void {
    this.mutate((d) => {
      const r = d.reviews.find((x) => x.id === reviewId);
      r?.comments.push({
        id: this.nextId("rc"),
        author: "You",
        at: d.now,
        body,
        path,
        line,
        resolved: false,
      });
    });
  }

  toggleCommentResolved(reviewId: string, commentId: string): void {
    this.mutate((d) => {
      const c = d.reviews.find((x) => x.id === reviewId)?.comments.find((x) => x.id === commentId);
      if (c) c.resolved = !c.resolved;
    });
  }

  rerunTests(runId: string): string | null {
    const source = this.state.data.testRuns.find((r) => r.id === runId);
    if (!source) return null;
    const id = this.nextId("tr");
    this.mutate(
      (d) => {
        d.testRuns.unshift({
          ...structuredClone(source),
          id,
          label: `${source.label} · rerun preview`,
          trigger: "Rerun requested in the preview",
          startedAt: d.now,
          simulated: true,
        });
      },
      {
        text: "Rerun preview created. It replays the recorded results; no test executed.",
        tone: "info",
      },
    );
    return id;
  }

  setAutoDeploy(envId: string, value: boolean): void {
    this.mutate(
      (d) => {
        const e = d.environments.find((x) => x.id === envId);
        if (e) e.autoDeploy = value;
      },
      { text: `Automatic deployment ${value ? "resumed" : "paused"} (simulated).`, tone: "info" },
    );
  }

  /* Security ------------------------------------------------------------------------------- */

  triageFinding(
    findingId: string,
    status: PreviewData["findings"][number]["status"],
    note: string,
    assigneeId: string | null,
  ): void {
    this.mutate(
      (d) => {
        const f = d.findings.find((x) => x.id === findingId);
        if (!f) return;
        f.status = status;
        f.assigneeId = assigneeId;
        f.history.push({
          at: d.now,
          by: "You",
          action: status.replace("_", " "),
          note: note || "(no note)",
        });
      },
      { text: "Triage recorded in the preview.", tone: "success" },
    );
  }

  addInvestigationNote(investigationId: string, body: string): void {
    this.mutate((d) => {
      d.investigations
        .find((x) => x.id === investigationId)
        ?.notes.push({ at: d.now, by: "You", body });
    });
  }

  requestCaseAccess(investigationId: string): void {
    this.mutate(
      (d) => {
        const i = d.investigations.find((x) => x.id === investigationId);
        if (i) i.accessRequested = true;
      },
      {
        text: "Access request recorded (simulated). A case owner decides; nothing was granted.",
        tone: "info",
      },
    );
  }

  /* Operations ----------------------------------------------------------------------------- */

  simulateRollback(deploymentId: string, reason: string): string | null {
    const current = this.state.data.deployments.find((x) => x.id === deploymentId);
    if (!current) return null;
    const previous = this.state.data.deployments.find(
      (x) =>
        x.environmentId === current.environmentId &&
        x.status === "succeeded" &&
        x.id !== current.id,
    );
    const id = this.nextId("d");
    this.mutate(
      (d) => {
        d.deployments.unshift({
          id,
          orgId: current.orgId,
          projectId: current.projectId,
          environmentId: current.environmentId,
          version: previous?.version ?? "previous version",
          commit: previous?.commit ?? "unknown",
          status: "rolled_back",
          startedAt: d.now,
          finishedAt: d.now,
          triggeredBy: "You",
          changeId: null,
          notes: `Simulated rollback review: ${reason}. Nothing was deployed.`,
          simulated: true,
        });
      },
      { text: "Rollback recorded as a simulation. No environment changed.", tone: "warning" },
    );
    return id;
  }

  /* Organization --------------------------------------------------------------------------- */

  changeMemberRole(orgId: string, userId: string, role: PreviewRole): void {
    this.mutate(
      (d) => {
        const m = d.memberships.find((x) => x.orgId === orgId && x.userId === userId);
        if (m) m.role = role;
      },
      { text: "Role changed in the preview (simulated).", tone: "success" },
    );
  }

  removeMember(orgId: string, userId: string): void {
    this.mutate(
      (d) => {
        d.memberships = d.memberships.filter((x) => !(x.orgId === orgId && x.userId === userId));
        d.teams.forEach((t) => {
          if (t.orgId === orgId) t.memberIds = t.memberIds.filter((id) => id !== userId);
        });
      },
      { text: "Member removed in the preview (simulated).", tone: "warning" },
    );
  }

  createTeam(orgId: string, name: string, description: string): string {
    const id = this.nextId("team");
    this.mutate(
      (d) => {
        d.teams.push({ id, orgId, name, description, memberIds: [] });
      },
      { text: `Team ${name} created (simulated).`, tone: "success" },
    );
    return id;
  }

  setTeamMember(teamId: string, userId: string, member: boolean): void {
    this.mutate((d) => {
      const t = d.teams.find((x) => x.id === teamId);
      if (!t) return;
      t.memberIds = member
        ? Array.from(new Set([...t.memberIds, userId]))
        : t.memberIds.filter((x) => x !== userId);
    });
  }

  invite(orgId: string, email: string, role: PreviewRole): void {
    this.mutate(
      (d) => {
        const days = Number(d.orgSettings[orgId]?.["invitation.expiry"] ?? 7);
        d.invitations.unshift({
          id: this.nextId("inv"),
          orgId,
          email,
          role,
          invitedBy: d.currentUserId,
          sentAt: d.now,
          expiresAt: new Date(Date.parse(d.now) + days * 86_400_000).toISOString(),
          status: "pending",
          resentCount: 0,
        });
      },
      { text: `Invitation to ${email} recorded (simulated). No email was sent.`, tone: "success" },
    );
  }

  resendInvitation(id: string): void {
    this.mutate(
      (d) => {
        const inv = d.invitations.find((x) => x.id === id);
        if (!inv) return;
        inv.resentCount += 1;
        inv.sentAt = d.now;
        inv.status = "pending";
      },
      { text: "Invitation resent (simulated). No email was sent.", tone: "info" },
    );
  }

  revokeInvitation(id: string): void {
    this.mutate(
      (d) => {
        const inv = d.invitations.find((x) => x.id === id);
        if (inv) inv.status = "revoked";
      },
      { text: "Invitation revoked (simulated).", tone: "warning" },
    );
  }

  acceptInvitation(id: string): string | null {
    const inv = this.state.data.invitations.find((x) => x.id === id);
    if (!inv || inv.status !== "pending") return null;
    // As the API: an unconfirmed address can't accept (`auth.forbidden`, `email_unverified`).
    if (!this.state.data.profile.emailVerified) return null;
    const org = this.state.data.organizations.find((o) => o.id === inv.orgId);
    this.mutate(
      (d) => {
        const i = d.invitations.find((x) => x.id === id);
        if (i) i.status = "accepted";
        if (!d.memberships.some((m) => m.orgId === inv.orgId && m.userId === d.currentUserId)) {
          d.memberships.push({
            orgId: inv.orgId,
            userId: d.currentUserId,
            role: inv.role,
            joinedAt: d.now,
            lastActiveAt: d.now,
          });
        }
      },
      {
        text: `You joined ${org?.name ?? "the organization"} in this preview (simulated).`,
        tone: "success",
      },
    );
    return org?.slug ?? null;
  }

  declineInvitation(id: string): void {
    this.mutate(
      (d) => {
        const inv = d.invitations.find((x) => x.id === id);
        if (inv && inv.status === "pending") inv.status = "revoked";
      },
      {
        text: "Invitation declined (simulated). The organization is told you declined.",
        tone: "info",
      },
    );
  }

  /** A first organization: free plan, you as owner, everything empty. */
  createOrganization(name: string, slug: string): void {
    const now = this.state.data.now;
    const id = this.nextId("org");
    this.mutate(
      (d) => {
        d.organizations.push({
          id,
          slug,
          name,
          planId: "free",
          region: "Sample region A",
          createdAt: now,
          isNew: true,
          governance: "managed",
        });
        d.memberships.push({
          orgId: id,
          userId: d.currentUserId,
          role: "owner",
          joinedAt: now,
          lastActiveAt: now,
        });
        d.subscriptions.push({
          orgId: id,
          planId: "free",
          status: "active",
          seatsIncluded: 1,
          renewsAt: new Date(Date.parse(now) + 30 * 86_400_000).toISOString(),
          pendingChange: null,
        });
        d.orgSettings[id] = {};
        d.orgSettingsRevision[id] = 1;
      },
      { text: `${name} created in this preview (simulated). You are its owner.`, tone: "success" },
    );
  }

  /* Personal workspaces and old cases ------------------------------------------------------- */

  /**
   * `PUT /api/v1/me/personal-workspace`: the caller's personal workspace, created the first time and
   * only when asked. Asking again changes nothing. An unconfirmed address is refused.
   */
  ensurePersonalWorkspace():
    { ok: true; slug: string } | { ok: false; reason: "email_unverified" } {
    const d0 = this.state.data;
    const existing = d0.organizations.find(
      (o) =>
        o.governance === "personal" &&
        d0.memberships.some((m) => m.orgId === o.id && m.userId === d0.currentUserId),
    );
    if (existing) return { ok: true, slug: existing.slug };
    if (!d0.profile.emailVerified) return { ok: false, reason: "email_unverified" };
    const now = d0.now;
    this.mutate(
      (d) => {
        d.organizations.push({
          id: PERSONAL_ORG_ID,
          slug: PERSONAL_ORG_SLUG,
          name: "Personal workspace",
          planId: "free",
          region: "Sample region A",
          createdAt: now,
          isNew: true,
          governance: "personal",
        });
        d.memberships.push({
          orgId: PERSONAL_ORG_ID,
          userId: d.currentUserId,
          role: "owner",
          joinedAt: now,
          lastActiveAt: now,
        });
        if (!d.subscriptions.some((s) => s.orgId === PERSONAL_ORG_ID))
          d.subscriptions.push({
            orgId: PERSONAL_ORG_ID,
            planId: "free",
            status: "active",
            seatsIncluded: 1,
            renewsAt: new Date(Date.parse(now) + 30 * 86_400_000).toISOString(),
            pendingChange: null,
          });
        d.orgSettings[PERSONAL_ORG_ID] ??= {};
        d.orgSettingsRevision[PERSONAL_ORG_ID] ??= 1;
      },
      {
        text: "Personal workspace created in this preview (simulated). Only you work in it.",
        tone: "success",
      },
    );
    return { ok: true, slug: PERSONAL_ORG_SLUG };
  }

  /**
   * `POST /orgs/{org_id}/convert`: a personal workspace becomes a managed organization for good. Its
   * cases close, also for the person who opened them; opening one again takes a handover.
   */
  convertOrganization(orgId: string): boolean {
    const d0 = this.state.data;
    const org = d0.organizations.find((o) => o.id === orgId);
    const owner = d0.memberships.some(
      (m) => m.orgId === orgId && m.userId === d0.currentUserId && m.role === "owner",
    );
    if (!org || org.governance !== "personal" || !owner) return false;
    this.mutate(
      (d) => {
        const o = d.organizations.find((x) => x.id === orgId)!;
        o.governance = "managed";
        o.convertedAt = d.now;
        o.formerOwnerId = d.currentUserId;
        for (const inv of d.investigations.filter((i) => i.orgId === orgId)) {
          d.historicalCases.push({
            id: `hc-${inv.id}`,
            orgId,
            title: inv.title,
            createdAt: inv.openedAt,
            handover: null,
          });
        }
        d.investigations = d.investigations.filter((i) => i.orgId !== orgId);
      },
      {
        text: "Turned into an organization in this preview (simulated). This cannot be undone.",
        tone: "warning",
      },
    );
    return true;
  }

  /**
   * Asks to open a case from the personal-workspace time, with a lead and a reason. The former owner
   * asks; once they have left, an owner asks in their place (`recovery`). A newer request replaces a
   * pending one. Mirrors the API's refusals.
   */
  requestCaseHandover(
    caseId: string,
    leadId: string,
    reason: string,
    role: PreviewRole,
  ):
    | { ok: true; recovery: boolean }
    | { ok: false; reason: "personal_owner_present" | "forbidden" | "invalid" } {
    const d0 = this.state.data;
    const hc = d0.historicalCases.find((c) => c.id === caseId);
    const org = hc && d0.organizations.find((o) => o.id === hc.orgId);
    if (!hc || !org || !reason.trim()) return { ok: false, reason: "invalid" };
    const isMember = (userId: string | undefined) =>
      !!userId && d0.memberships.some((m) => m.orgId === org.id && m.userId === userId);
    if (!isMember(leadId)) return { ok: false, reason: "invalid" };
    const formerPresent = isMember(org.formerOwnerId);
    let recovery: boolean;
    if (org.formerOwnerId === d0.currentUserId && formerPresent) recovery = false;
    else if (role === "owner" && !formerPresent) recovery = true;
    else if (role === "owner") return { ok: false, reason: "personal_owner_present" };
    else return { ok: false, reason: "forbidden" };
    this.mutate(
      (d) => {
        const c = d.historicalCases.find((x) => x.id === caseId)!;
        if (c.handover?.status === "pending") c.handover.status = "replaced";
        c.handover = {
          id: this.nextId("ho"),
          status: "pending",
          recovery,
          leadId,
          reason: reason.trim(),
          requestedBy: d.currentUserId,
          requestedAt: d.now,
          expiresAt: new Date(Date.parse(d.now) + 7 * 86_400_000).toISOString(),
        };
      },
      {
        text: "Request recorded in this preview (simulated). A security analyst who did not ask decides within 7 days.",
        tone: "info",
      },
    );
    return { ok: true, recovery };
  }

  /**
   * Approves or rejects a pending handover. Only a security analyst who neither asked nor leads the
   * case decides; a rejection needs a reason; an expired request cannot be decided.
   */
  decideCaseHandover(
    caseId: string,
    decision: "approve" | "reject",
    role: PreviewRole,
    reason = "",
  ):
    | { ok: true }
    | {
        ok: false;
        reason:
          "forbidden" | "separation_of_duties" | "already_decided" | "request_expired" | "invalid";
      } {
    const d0 = this.state.data;
    const h = d0.historicalCases.find((c) => c.id === caseId)?.handover;
    if (!h) return { ok: false, reason: "invalid" };
    if (role !== "security") return { ok: false, reason: "forbidden" };
    if (h.requestedBy === d0.currentUserId || h.leadId === d0.currentUserId)
      return { ok: false, reason: "separation_of_duties" };
    if (h.status !== "pending") return { ok: false, reason: "already_decided" };
    if (Date.parse(h.expiresAt) <= Date.parse(d0.now))
      return { ok: false, reason: "request_expired" };
    if (decision === "reject" && !reason.trim()) return { ok: false, reason: "invalid" };
    this.mutate(
      (d) => {
        const x = d.historicalCases.find((c) => c.id === caseId)!.handover!;
        x.status = decision === "approve" ? "approved" : "rejected";
        x.decidedBy = d.currentUserId;
        x.decidedAt = d.now;
        if (decision === "reject") x.decisionReason = reason.trim();
      },
      {
        text:
          decision === "approve"
            ? "Approved in this preview (simulated). The case would open for its lead."
            : "Rejected in this preview (simulated). The case stays closed.",
        tone: decision === "approve" ? "success" : "info",
      },
    );
    return { ok: true };
  }

  /** Preview control for state S3: what the API would report as the organization's status. */
  setOrganizationStatus(orgId: string, status: "active" | "suspended" | "pending_deletion"): void {
    this.mutate(
      (d) => {
        const o = d.organizations.find((x) => x.id === orgId);
        if (o) o.status = status;
      },
      {
        text:
          status === "active"
            ? "The organization is active again in this preview."
            : "Organization status changed in this preview (simulated). Only the API sets it.",
        tone: "info",
      },
    );
  }

  /** Preview simulation for state S10. */
  setPlanFull(full: boolean): void {
    this.emit({ ...this.state, session: { ...this.state.session, planFull: full } });
  }

  /**
   * `restoreProject` (action `project.archive`): an archived project counts again from then on, so
   * the plan needs room for it. Refusals as the API gives them.
   */
  restoreProject(
    projectId: string,
    role: PreviewRole,
  ): { ok: true } | { ok: false; code: "auth.forbidden" | "entitlement.limit_reached" } {
    const p = this.state.data.projects.find((x) => x.id === projectId);
    if (!p || p.status !== "archived") return { ok: true };
    if (role !== "owner" && role !== "admin") return { ok: false, code: "auth.forbidden" };
    if (this.state.session.planFull) return { ok: false, code: "entitlement.limit_reached" };
    this.mutate(
      (d) => {
        const x = d.projects.find((y) => y.id === projectId)!;
        x.status = "active";
        x.updatedAt = d.now;
      },
      { text: `${p.name} restored in this preview (simulated).`, tone: "success" },
    );
    return { ok: true };
  }

  /**
   * `reopenCase` (action `case.scope.update`, a recent second factor): evidence becomes readable
   * again under the case's scope, and the case counts again, so the plan needs room for it.
   */
  reopenCase(
    caseId: string,
    role: PreviewRole,
  ): { ok: true } | { ok: false; code: "auth.forbidden" | "entitlement.limit_reached" } {
    const c = this.state.data.investigations.find((x) => x.id === caseId);
    if (!c || c.status !== "closed") return { ok: true };
    if (role !== "security") return { ok: false, code: "auth.forbidden" };
    if (this.state.session.planFull) return { ok: false, code: "entitlement.limit_reached" };
    this.mutate(
      (d) => {
        d.investigations.find((y) => y.id === caseId)!.status = "open";
      },
      { text: `${caseId.toUpperCase()} reopened in this preview (simulated).`, tone: "success" },
    );
    return { ok: true };
  }

  /** Preview simulation for state S9: a scope change the evidence store has not confirmed yet. */
  setCaseScopeConfirmed(caseId: string, confirmed: boolean): void {
    this.mutate((d) => {
      const c = d.investigations.find((y) => y.id === caseId);
      if (c) c.scopeConfirmed = confirmed;
    });
  }

  /** Preview control for states S4 and P1: whether the account's address is confirmed. */
  setEmailVerified(verified: boolean): void {
    this.mutate(
      (d) => {
        d.profile.emailVerified = verified;
      },
      {
        text: verified
          ? "Email address marked as confirmed in this preview (simulated)."
          : "Email address marked as unconfirmed in this preview (simulated).",
        tone: "info",
      },
    );
  }

  /** Leaving an organization you are not the only owner of. */
  leaveOrganization(orgId: string): void {
    this.mutate(
      (d) => {
        d.memberships = d.memberships.filter(
          (m) => !(m.orgId === orgId && m.userId === d.currentUserId),
        );
      },
      { text: "You left the organization (simulated).", tone: "warning" },
    );
  }

  revokeOtherSessions(): void {
    this.mutate(
      (d) => {
        d.sessions.forEach((s) => {
          if (!s.current) s.revoked = true;
        });
      },
      { text: "Every other session revoked (simulated).", tone: "warning" },
    );
  }

  setIntegrationState(id: string, state: "connected" | "not_connected"): void {
    this.mutate(
      (d) => {
        const i = d.integrations.find((x) => x.id === id);
        if (!i) return;
        i.state = state;
        i.connectedAt = state === "connected" ? d.now : null;
        i.connectedBy = state === "connected" ? d.currentUserId : null;
        i.account = state === "connected" ? (i.account ?? "sample account") : null;
        i.detail =
          state === "connected"
            ? "Connected in this preview (simulated). No provider was contacted."
            : "Disconnected in this preview (simulated).";
      },
      {
        text: `${state === "connected" ? "Connected" : "Disconnected"} (simulated). No provider was contacted.`,
        tone: "info",
      },
    );
  }

  /* Billing (synthetic) -------------------------------------------------------------------- */

  schedulePlanChange(orgId: string, planId: PlanId): void {
    this.mutate(
      (d) => {
        const s = d.subscriptions.find((x) => x.orgId === orgId);
        if (s) s.pendingChange = { planId, effectiveAt: s.renewsAt };
      },
      {
        text: "Plan change recorded in this preview only. No payment was taken and no provider was contacted.",
        tone: "info",
      },
    );
  }
  cancelPlanChange(orgId: string): void {
    this.mutate(
      (d) => {
        const s = d.subscriptions.find((x) => x.orgId === orgId);
        if (s) s.pendingChange = null;
      },
      { text: "Scheduled plan change withdrawn (simulated).", tone: "info" },
    );
  }
  setDefaultPaymentMethod(id: string): void {
    this.mutate(
      (d) => {
        const pm = d.paymentMethods.find((x) => x.id === id);
        if (!pm) return;
        d.paymentMethods.forEach((x) => {
          if (x.orgId === pm.orgId) x.isDefault = x.id === id;
        });
      },
      { text: "Default payment method changed (simulated). Nothing was charged.", tone: "info" },
    );
  }
  removePaymentMethod(id: string): void {
    this.mutate(
      (d) => {
        d.paymentMethods = d.paymentMethods.filter((x) => x.id !== id);
      },
      { text: "Payment method removed from the preview (simulated).", tone: "warning" },
    );
  }

  /* Settings and API keys ------------------------------------------------------------------ */

  /** Simulates the server's settings write: the same rules decide, and the revision guards conflicts. */
  writeOrgSetting(
    orgId: string,
    key: string,
    value: SettingValue | null,
    role: PreviewRole,
    expectedRevision: number,
  ): { ok: true } | { ok: false; message: string; code: string } {
    const def = settingRegistry.find((s) => s.key === key);
    if (!def) return { ok: false, code: "unknown_key", message: "Unknown setting." };
    const data = this.state.data;
    const current = data.orgSettings[orgId]?.[key];
    const currentRevision = data.orgSettingsRevision[orgId] ?? 0;
    if (value !== null) {
      const result = evaluateChange({
        def,
        role,
        scope: "organization",
        value,
        currentValue: current ?? def.default,
        expectedRevision,
        currentRevision,
      });
      if (!result.ok) return { ok: false, code: result.code, message: result.message };
    } else {
      const writers = def.writers.organization ?? [];
      if (!writers.includes(role))
        return {
          ok: false,
          code: "forbidden",
          message: `Your role (${role}) cannot change this setting.`,
        };
      if (expectedRevision !== currentRevision)
        return {
          ok: false,
          code: "stale_revision",
          message:
            "These settings changed since you opened them. Reload to see the latest revision.",
        };
    }
    this.mutate(
      (d) => {
        d.orgSettings[orgId] = { ...(d.orgSettings[orgId] ?? {}), [key]: value };
        d.orgSettingsRevision[orgId] = currentRevision + 1;
        d.activity.unshift({
          id: this.nextId("act"),
          orgId,
          at: d.now,
          actor: "You",
          kind: "settings",
          summary: `${value === null ? "reset" : "changed"} ${key} (simulated)`,
          href: settingHref(def.section),
          projectId: null,
        });
      },
      {
        text:
          value === null
            ? `${def.label} reset to inherit (simulated).`
            : `${def.label} saved in this preview (simulated).`,
        tone: "success",
      },
    );
    return { ok: true };
  }

  /** Bumps the revision as if another administrator saved first, to demonstrate a conflict. */
  simulateConcurrentEdit(orgId: string): void {
    this.mutate(
      (d) => {
        d.orgSettingsRevision[orgId] = (d.orgSettingsRevision[orgId] ?? 0) + 1;
      },
      {
        text: "Simulated: another administrator saved a change. Your next save will meet a stale revision.",
        tone: "warning",
      },
    );
  }

  createApiKey(orgId: string, name: string, scopes: string[], expiryDays: number | null): ApiKey {
    const now = this.state.data.now;
    const key: ApiKey = {
      id: this.nextId("key"),
      orgId,
      name,
      prefix: `afk_sample_${(this.state.counter + 4096).toString(16)}`,
      scopes,
      createdBy: this.state.data.currentUserId,
      createdAt: now,
      expiresAt:
        expiryDays === null
          ? null
          : new Date(Date.parse(now) + expiryDays * 86_400_000).toISOString(),
      lastUsedAt: null,
      status: "active",
    };
    this.mutate(
      (d) => {
        d.apiKeys.unshift(key);
      },
      { text: `Key “${name}” recorded (simulated). No secret was generated.`, tone: "success" },
    );
    return key;
  }
  /**
   * `rotateServiceIdentity`, simulated: a new identifier, and the former credential stops at once.
   * The preview generates no secret; the screen shows a labelled sample value instead.
   */
  rotateApiKey(id: string): ApiKey | null {
    const k = this.state.data.apiKeys.find((x) => x.id === id);
    if (!k || k.status !== "active") return null;
    const prefix = `afk_sample_${(this.state.counter + 8192).toString(16)}`;
    this.mutate(
      (d) => {
        const x = d.apiKeys.find((y) => y.id === id)!;
        x.prefix = prefix;
        x.lastUsedAt = null;
      },
      {
        text: `Key “${k.name}” rotated (simulated). No secret was generated.`,
        tone: "success",
      },
    );
    return { ...k, prefix, lastUsedAt: null };
  }
  revokeApiKey(id: string): void {
    this.mutate(
      (d) => {
        const k = d.apiKeys.find((x) => x.id === id);
        if (k) k.status = "revoked";
      },
      { text: "Key revoked in the preview (simulated).", tone: "warning" },
    );
  }

  /* Account -------------------------------------------------------------------------------- */

  /** `PATCH /api/v1/me` with If-Match: a profile changed since it was read is refused (S6). */
  updateProfile(
    patch: {
      name: string;
      displayName: string;
      title: string;
      timezone: string;
    },
    ifMatch = this.state.data.profile.revision ?? 1,
  ): { ok: true } | { ok: false; code: "precondition.failed" } {
    if (ifMatch !== (this.state.data.profile.revision ?? 1))
      return { ok: false, code: "precondition.failed" };
    this.mutate(
      (d) => {
        d.profile = { ...d.profile, ...patch, revision: (d.profile.revision ?? 1) + 1 };
        const u = d.users.find((x) => x.id === d.currentUserId);
        if (u) u.name = patch.name;
      },
      { text: "Profile saved in this preview only.", tone: "success" },
    );
    return { ok: true };
  }
  /** Preview simulation for state S6: the profile is changed from another device. */
  simulateProfileChangedElsewhere(): void {
    this.mutate(
      (d) => {
        d.profile = {
          ...d.profile,
          title: d.profile.title ? `${d.profile.title} (changed elsewhere)` : "Changed elsewhere",
          revision: (d.profile.revision ?? 1) + 1,
        };
      },
      { text: "Your profile was changed on another device (simulated).", tone: "info" },
    );
  }
  revokeSession(id: string): void {
    this.mutate(
      (d) => {
        const s = d.sessions.find((x) => x.id === id);
        if (s && !s.current) s.revoked = true;
      },
      {
        text: "Session revoked (simulated). That device would be signed out within a minute.",
        tone: "warning",
      },
    );
  }
}

const SIM_STEPS = ["Queue the run", "Plan", "Work in the workspace", "Verify"];

function settingHref(section: string): string {
  return section === "general"
    ? "/settings"
    : section === "api"
      ? "/settings/api"
      : `/settings/${section}`;
}

const StoreContext = createContext<PreviewStore | null>(null);

export function PreviewProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new PreviewStore());
  // The server always renders the new-account dataset; a stored "sample on" choice applies after
  // hydration, so both renders match.
  useEffect(() => {
    if (readSampleChoice()) store.setSampleData(true, false);
    store.markHydrated();
  }, [store]);
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): PreviewStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error("useStore must be used inside PreviewProvider");
  return store;
}

export function usePreviewState(): PreviewState {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, store.get, store.getServerSnapshot);
}

export function usePreviewData(): PreviewData {
  return usePreviewState().data;
}
