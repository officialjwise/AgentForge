"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { loadPluginCatalogue, loadPluginSeed } from "@/data/preview";
import { useOrgContext } from "./context";
import type {
  AccessRequest,
  DeliveryStatus,
  TaskItem,
  PendingGrant,
  PluginApproval,
  PluginConnection,
  PluginListing,
  PluginPolicy,
  PluginSeed,
  ProjectBrief,
  ProposedAction,
  RepositoryOwner,
  SimulatedOutcome,
} from "./plugin-types";

/**
 * The plugins preview store: one in-memory copy per browser tab, kept per organization so nothing
 * follows you into another workspace. Leaving a workspace clears what was in progress there: a
 * connection that left for the provider, the New project brief, unsent edits to reviewed actions and
 * the tools picked for the next task. Connections, requests and policy stay, as they would on the
 * server. Nothing is persisted and no credential exists anywhere in it.
 */

export interface PluginSlice extends PluginSeed {
  pending: PendingGrant | null;
  brief: ProjectBrief | null;
  composerTools: string[];
  /** Preview control: how the simulated provider answers the next send or repository creation. */
  nextOutcome: SimulatedOutcome;
  counter: number;
}

type State = Readonly<Record<string, PluginSlice>>;

const SENT = new Set(["sending", "accepted", "failed", "uncertain", "saved", "cancelled"]);
const LOCKED = new Set(["sending", "accepted", "uncertain", "cancelled"]);

/** The time it takes the simulated provider to answer, so the sending state can be seen. */
export const SEND_DELAY_MS = 700;

function fresh(orgId: string): PluginSlice {
  return {
    ...loadPluginSeed(orgId),
    pending: null,
    brief: null,
    composerTools: [],
    nextOutcome: "accepted",
    counter: 0,
  };
}

export type ConnectResult = "approved" | "denied" | "expired" | "wrong_account";

export type RepoCreateResult =
  | { ok: true; fullName: string; connection: "connected" | "pending" }
  | { ok: false; reason: "policy_denied" | "name_taken" | "invalid_name" | "failed" };

export const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Why an action cannot be approved as it stands, or null. A mail needs a valid recipient. */
export function actionProblem(a: ProposedAction): string | null {
  if (a.kind !== "mail") return null;
  const all = [...a.to, ...a.cc, ...a.bcc];
  if (!a.to.length) return "Add at least one recipient in To before you review it.";
  const bad = all.filter((x) => !EMAIL.test(x));
  return bad.length ? `Correct ${bad.join(", ")} before you review it.` : null;
}

export class PluginStore {
  readonly catalogue: readonly PluginListing[] = loadPluginCatalogue();
  private state: State = {};
  private listeners = new Set<() => void>();
  private timers = new Set<ReturnType<typeof setTimeout>>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): State => this.state;

  /** Seeds read before the first change, cached so every render sees the same object. */
  private seeds = new Map<string, PluginSlice>();

  slice(orgId: string): PluginSlice {
    const existing = this.state[orgId];
    if (existing) return existing;
    let seed = this.seeds.get(orgId);
    if (!seed) {
      seed = fresh(orgId);
      this.seeds.set(orgId, seed);
    }
    return seed;
  }

  private update(orgId: string, fn: (s: PluginSlice) => PluginSlice): void {
    this.state = { ...this.state, [orgId]: fn(this.slice(orgId)) };
    this.listeners.forEach((l) => l());
  }

  private id(orgId: string, prefix: string): string {
    const n = this.slice(orgId).counter + 1;
    this.state = { ...this.state, [orgId]: { ...this.slice(orgId), counter: n } };
    return `${prefix}-${n}`;
  }

  listing(id: string): PluginListing | undefined {
    return this.catalogue.find((p) => p.id === id);
  }

  /** Forget everything in every workspace (Reset sample data). */
  resetAll(): void {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.state = {};
    this.seeds.clear();
    this.listeners.forEach((l) => l());
  }

  /** Leaving a workspace: drop what was in progress there (see the class comment). */
  leave(orgId: string): void {
    if (!this.state[orgId]) return;
    const seed = loadPluginSeed(orgId);
    this.update(orgId, (s) => ({
      ...s,
      pending: null,
      brief: null,
      composerTools: [],
      actions: s.actions.map((a) =>
        SENT.has(a.status) ? a : (seed.actions.find((x) => x.id === a.id) ?? a),
      ),
    }));
  }

  /* Connections --------------------------------------------------------------------------- */

  startConnect(orgId: string, grant: Omit<PendingGrant, "startedAt">): void {
    this.update(orgId, (s) => ({ ...s, pending: { ...grant, startedAt: Date.now() } }));
  }

  cancelConnect(orgId: string): void {
    this.update(orgId, (s) => ({ ...s, pending: null }));
  }

  /** The provider's answer, as the preview simulates it. Only `approved` creates a connection. */
  completeConnect(
    orgId: string,
    result: ConnectResult,
    actor: { id: string; name: string },
    now: string,
  ): void {
    const s = this.slice(orgId);
    const grant = s.pending;
    if (!grant) return;
    if (result !== "approved") {
      // Wrong account keeps the setup open so another account can be chosen.
      if (result !== "wrong_account") this.update(orgId, (x) => ({ ...x, pending: null }));
      return;
    }
    const listing = this.listing(grant.pluginId);
    const existing = s.connections.find(
      (c) =>
        c.pluginId === grant.pluginId && c.account === grant.account && c.owner === grant.owner,
    );
    const connection: PluginConnection = {
      id: existing?.id ?? this.id(orgId, "pc"),
      pluginId: grant.pluginId,
      owner: grant.owner,
      account: grant.account,
      status: "connected",
      scopes: listing?.scopes.map((x) => x.id) ?? [],
      resources: existing?.resources ?? ["Chosen at the provider"],
      connectedBy: actor.id,
      connectedAt: now,
      lastSyncAt: now,
      failure: null,
      pendingReminders: existing?.pendingReminders ?? 0,
      paused: false,
    };
    const activityId = this.id(orgId, "pa");
    // A GitHub connection makes its account available as a repository owner (simulated: an
    // organization installation can create repositories, a personal one cannot).
    const login = grant.account.split(" ")[0]!;
    const owners =
      grant.pluginId === "github" && !s.owners.some((o) => o.login === login)
        ? [
            ...s.owners,
            {
              login,
              kind: grant.owner === "organization" ? ("organization" as const) : ("user" as const),
              canCreate: grant.owner === "organization",
              installed: true,
              repositories: [],
            },
          ]
        : s.owners.map((o) =>
            grant.pluginId === "github" && o.login === login ? { ...o, installed: true } : o,
          );
    this.update(orgId, (x) => ({
      ...x,
      owners,
      pending: null,
      connections: existing
        ? x.connections.map((c) => (c.id === existing.id ? connection : c))
        : [...x.connections, connection],
      activity: [
        {
          id: activityId,
          at: now,
          actor: actor.name,
          pluginId: grant.pluginId,
          summary: `${existing ? "Reconnected" : "Connected"} ${listing?.name ?? grant.pluginId} as ${grant.account}`,
          receipt: `rcpt_…${activityId.replace(/\D/g, "").padStart(4, "0")}`,
        },
        ...x.activity,
      ],
    }));
  }

  narrowScopes(orgId: string, connectionId: string, scopes: string[]): void {
    this.update(orgId, (s) => ({
      ...s,
      connections: s.connections.map((c) => (c.id === connectionId ? { ...c, scopes } : c)),
    }));
  }

  setPaused(orgId: string, connectionId: string, paused: boolean): void {
    this.update(orgId, (s) => ({
      ...s,
      connections: s.connections.map((c) => (c.id === connectionId ? { ...c, paused } : c)),
    }));
  }

  disconnect(orgId: string, connectionId: string, actor: string, now: string): void {
    const c = this.slice(orgId).connections.find((x) => x.id === connectionId);
    if (!c) return;
    const activityId = this.id(orgId, "pa");
    this.update(orgId, (s) => ({
      ...s,
      connections: s.connections.filter((x) => x.id !== connectionId),
      activity: [
        {
          id: activityId,
          at: now,
          actor,
          pluginId: c.pluginId,
          summary: `Disconnected ${c.account}${c.pendingReminders ? `; ${c.pendingReminders} pending reminders stopped` : ""}`,
          receipt: `rcpt_…${activityId.replace(/\D/g, "").padStart(4, "0")}`,
        },
        ...s.activity,
      ],
    }));
  }

  addPlugin(
    orgId: string,
    pluginId: string,
    now: string,
    inactiveReason: string | null = null,
  ): void {
    this.update(orgId, (s) =>
      s.added.some((a) => a.pluginId === pluginId)
        ? s
        : { ...s, added: [...s.added, { pluginId, addedAt: now, inactiveReason }] },
    );
  }

  removePlugin(orgId: string, pluginId: string): void {
    this.update(orgId, (s) => ({ ...s, added: s.added.filter((a) => a.pluginId !== pluginId) }));
  }

  /* Organization policy and requests -------------------------------------------------------- */

  requestAccess(
    orgId: string,
    pluginId: string,
    userId: string,
    reason: string,
    now: string,
  ): AccessRequest {
    const request: AccessRequest = {
      id: this.id(orgId, "ar"),
      pluginId,
      requestedBy: userId,
      reason,
      at: now,
      status: "pending",
      decidedBy: null,
      decidedAt: null,
    };
    this.update(orgId, (s) => ({ ...s, requests: [request, ...s.requests] }));
    return request;
  }

  /** Decides a request. Nobody decides their own; a decided request cannot be decided again. */
  decideRequest(
    orgId: string,
    requestId: string,
    decision: "granted" | "denied" | "revoked",
    by: string,
    now: string,
  ): "ok" | "own_request" | "already_decided" {
    const r = this.slice(orgId).requests.find((x) => x.id === requestId);
    if (!r) return "already_decided";
    if (r.requestedBy === by) return "own_request";
    if (decision === "revoked" ? r.status !== "granted" : r.status !== "pending")
      return "already_decided";
    this.update(orgId, (s) => ({
      ...s,
      requests: s.requests.map((x) =>
        x.id === requestId ? { ...x, status: decision, decidedBy: by, decidedAt: now } : x,
      ),
      policy:
        decision === "granted" && !s.policy.approved.some((a) => a.pluginId === r.pluginId)
          ? {
              ...s.policy,
              approved: [
                ...s.policy.approved,
                { pluginId: r.pluginId, actions: "read", teams: "all", projects: "all" },
              ],
            }
          : s.policy,
    }));
    return "ok";
  }

  setApproval(orgId: string, pluginId: string, approval: PluginApproval | null): void {
    this.update(orgId, (s) => ({
      ...s,
      policy: {
        ...s.policy,
        approved: approval
          ? [...s.policy.approved.filter((a) => a.pluginId !== pluginId), approval]
          : s.policy.approved.filter((a) => a.pluginId !== pluginId),
      },
    }));
  }

  setPolicyFlag(orgId: string, flag: keyof Omit<PluginPolicy, "approved">, value: boolean): void {
    this.update(orgId, (s) => ({ ...s, policy: { ...s.policy, [flag]: value } }));
  }

  /* Reviewed actions ----------------------------------------------------------------------- */

  setNextOutcome(orgId: string, outcome: SimulatedOutcome): void {
    this.update(orgId, (s) => ({ ...s, nextOutcome: outcome }));
  }

  /** An edit makes a new revision. Any approval was for the old one, so it no longer applies. */
  editAction(orgId: string, id: string, patch: Partial<ProposedAction>): void {
    this.update(orgId, (s) => ({
      ...s,
      actions: s.actions.map((a) =>
        // Nothing in flight, delivered, cancelled or of unknown outcome can be edited: an edit
        // would turn it back into a draft that could be sent a second time.
        a.id !== id || LOCKED.has(a.status)
          ? a
          : ({
              ...a,
              ...patch,
              revision: a.revision + 1,
              approvedRevision: null,
              status: a.status === "failed" ? "failed" : "draft",
            } as ProposedAction),
      ),
    }));
  }

  approveAction(orgId: string, id: string): void {
    this.update(orgId, (s) => ({
      ...s,
      actions: s.actions.map((a) =>
        a.id === id &&
        (a.status === "draft" || a.status === "failed" || a.status === "saved") &&
        !actionProblem(a)
          ? {
              ...a,
              approvedRevision: a.revision,
              status: a.status === "failed" ? "failed" : "approved",
            }
          : a,
      ),
    }));
  }

  /**
   * Sends an approved action. Refused (false) unless the approval is for the current revision, so
   * an edit after approval, or a second click while sending, sends nothing. For a list of items only
   * the items not yet accepted are sent: a retry never repeats what the provider accepted, and an
   * uncertain item is not resent at all.
   */
  sendAction(orgId: string, id: string): boolean {
    const s = this.slice(orgId);
    const a = s.actions.find((x) => x.id === id);
    if (!a || a.status === "sending" || a.approvedRevision !== a.revision) return false;
    if (a.status !== "approved" && a.status !== "failed") return false;
    const outcome = s.nextOutcome;
    this.update(orgId, (x) => ({
      ...x,
      actions: x.actions.map((y) =>
        y.id !== id
          ? y
          : y.kind === "tasks"
            ? {
                ...y,
                status: "sending",
                items: y.items.map((i) =>
                  i.status === "accepted" || i.status === "uncertain"
                    ? i
                    : { ...i, status: "sending" },
                ),
              }
            : { ...y, status: "sending" },
      ),
    }));
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.finishSend(orgId, id, outcome);
    }, SEND_DELAY_MS);
    this.timers.add(timer);
    return true;
  }

  private finishSend(orgId: string, id: string, outcome: SimulatedOutcome): void {
    const failure = "The provider refused it (simulated: the preview's outcome control).";
    this.update(orgId, (s) => ({
      ...s,
      actions: s.actions.map((a) => {
        if (a.id !== id) return a;
        if (a.kind !== "tasks")
          return {
            ...a,
            status: outcome,
            approvedRevision: outcome === "failed" ? null : a.approvedRevision,
            failure: outcome === "failed" ? failure : null,
          };
        let index = 0;
        const items = a.items.map((i): TaskItem => {
          if (i.status !== "sending") return i;
          // With a failing or uncertain outcome, the second item sent this time is the one affected.
          const hit = outcome !== "accepted" && index++ === 1;
          const status: DeliveryStatus = hit ? outcome : "accepted";
          return { ...i, status, failure: status === "failed" ? failure : null };
        });
        const status = items.some((i) => i.status === "failed")
          ? "failed"
          : items.some((i) => i.status === "uncertain")
            ? "uncertain"
            : "accepted";
        return {
          ...a,
          items,
          status,
          approvedRevision: status === "failed" ? null : a.approvedRevision,
          failure: status === "failed" ? failure : null,
        };
      }),
    }));
  }

  /** The person checked the provider after an uncertain result (simulated). */
  resolveUncertain(orgId: string, id: string, delivered: boolean): void {
    this.update(orgId, (s) => ({
      ...s,
      actions: s.actions.map((a) => {
        if (a.id !== id) return a;
        if (a.kind !== "tasks")
          return a.status === "uncertain"
            ? {
                ...a,
                status: delivered ? "accepted" : "failed",
                approvedRevision: delivered ? a.approvedRevision : null,
                failure: delivered ? null : "Not found at the provider after checking.",
              }
            : a;
        const items = a.items.map((i) =>
          i.status === "uncertain"
            ? {
                ...i,
                status: delivered ? ("accepted" as const) : ("failed" as const),
                failure: delivered ? null : "Not found at the provider after checking.",
              }
            : i,
        );
        const failed = items.some((i) => i.status === "failed");
        return {
          ...a,
          items,
          status: failed ? "failed" : "accepted",
          approvedRevision: failed ? null : a.approvedRevision,
          failure: failed ? "Some items were not created." : null,
        };
      }),
    }));
  }

  saveActionDraft(orgId: string, id: string): void {
    this.update(orgId, (s) => ({
      ...s,
      actions: s.actions.map((a) =>
        a.id === id && !SENT.has(a.status) ? { ...a, status: "saved" } : a,
      ),
    }));
  }

  cancelAction(orgId: string, id: string): void {
    this.update(orgId, (s) => ({
      ...s,
      actions: s.actions.map((a) =>
        a.id === id && a.status !== "sending" && a.status !== "accepted"
          ? { ...a, status: "cancelled" }
          : a,
      ),
    }));
  }

  /* Composer and New project -------------------------------------------------------------- */

  toggleComposerTool(orgId: string, pluginId: string): void {
    this.update(orgId, (s) => ({
      ...s,
      composerTools: s.composerTools.includes(pluginId)
        ? s.composerTools.filter((x) => x !== pluginId)
        : [...s.composerTools, pluginId],
    }));
  }

  saveBrief(orgId: string, brief: ProjectBrief | null): void {
    this.update(orgId, (s) => ({ ...s, brief }));
  }

  /* Repositories -------------------------------------------------------------------------- */

  /**
   * Creates a repository at the provider (simulated). The visibility is the one the person
   * confirmed; nothing is pushed: a separate review comes before any push.
   */
  createRepository(
    orgId: string,
    input: { owner: string; name: string; visibility: "private" | "public"; description: string },
  ): RepoCreateResult {
    const s = this.slice(orgId);
    const owner = s.owners.find((o) => o.login === input.owner);
    if (!REPO_NAME.test(input.name)) return { ok: false, reason: "invalid_name" };
    if (!owner?.canCreate || !owner.installed) return { ok: false, reason: "policy_denied" };
    const fullName = `${owner.login}/${input.name}`;
    if (owner.repositories.some((r) => r.fullName.toLowerCase() === fullName.toLowerCase()))
      return { ok: false, reason: "name_taken" };
    if (s.nextOutcome === "failed") return { ok: false, reason: "failed" };
    const connection = s.nextOutcome === "uncertain" ? "pending" : "connected";
    this.update(orgId, (x) => ({
      ...x,
      owners: x.owners.map((o): RepositoryOwner =>
        o.login === owner.login
          ? {
              ...o,
              repositories: [
                ...o.repositories,
                {
                  fullName,
                  defaultBranch: "main",
                  branches: ["main"],
                  visibility: input.visibility,
                },
              ],
            }
          : o,
      ),
    }));
    return { ok: true, fullName, connection };
  }
}

const store = new PluginStore();
const EMPTY: State = {};

export function pluginStore(): PluginStore {
  return store;
}

export interface PluginView {
  store: PluginStore;
  orgId: string;
  slice: PluginSlice;
  catalogue: readonly PluginListing[];
  listing: (id: string) => PluginListing | undefined;
  connectionsFor: (pluginId: string) => PluginConnection[];
  approval: (pluginId: string) => PluginApproval | undefined;
  /** Whether this person may connect it here: an approved provider, or the person manages plugins. */
  mayConnect: (pluginId: string) => boolean;
  /** Whether the plugin is in "Your plugins": connected, or added. */
  isMine: (pluginId: string) => boolean;
  pendingRequest: (pluginId: string) => AccessRequest | undefined;
}

/** The plugin state of the organization in the URL. */
export function usePlugins(): PluginView {
  const ctx = useOrgContext();
  const state = useSyncExternalStore(store.subscribe, store.getState, () => EMPTY);
  const orgId = ctx.org?.id ?? "__none__";
  const slice = state[orgId] ?? store.slice(orgId);
  const manage = ctx.can("integrations.manage");
  const me = ctx.data.currentUserId;
  return useMemo(() => {
    const connectionsFor = (pluginId: string) =>
      slice.connections.filter(
        (c) => c.pluginId === pluginId && (c.owner === "organization" || c.connectedBy === me),
      );
    const approval = (pluginId: string) =>
      slice.policy.approved.find((a) => a.pluginId === pluginId);
    return {
      store,
      orgId,
      slice,
      catalogue: store.catalogue,
      listing: (id) => store.listing(id),
      connectionsFor,
      approval,
      mayConnect: (pluginId) => manage || Boolean(approval(pluginId)),
      isMine: (pluginId) =>
        connectionsFor(pluginId).length > 0 || slice.added.some((a) => a.pluginId === pluginId),
      pendingRequest: (pluginId) =>
        slice.requests.find(
          (r) => r.pluginId === pluginId && r.requestedBy === me && r.status === "pending",
        ),
    };
  }, [slice, orgId, manage, me]);
}

/** The workspace last shown in this tab. Module state, so it survives the shell remounting. */
let lastActive: string | null = null;

/**
 * Clears what was in progress in a workspace when the person moves to another one. Mounted once in
 * the workspace shell.
 */
export function useLeaveWorkspaceReset(orgId: string | null): void {
  useEffect(() => {
    if (!orgId) return;
    if (lastActive && lastActive !== orgId) store.leave(lastActive);
    lastActive = orgId;
  }, [orgId]);
}
