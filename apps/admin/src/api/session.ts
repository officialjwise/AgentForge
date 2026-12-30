"use client";

import type { Administration } from "@agentforge/sdk-administration";
import { useSyncExternalStore } from "react";
import { adminClient, send, setCsrfToken, type AdminClient } from "./client";
import type { Problem } from "./problem";
import type { StaffMe } from "./roles";

export type StaffSession = Administration.components["schemas"]["StaffSession"];

/** What the server said about this browser's staff session. Nothing here is decided locally. */
export type SessionState =
  | { status: "loading" }
  /** 401. `ended`: there was a session and it is over (`auth.session_revoked`). */
  | { status: "signed_out"; ended: boolean }
  /** No usable answer, or a refusal other than 401. Never treated as signed out or signed in. */
  | { status: "unavailable"; problem: Problem }
  | { status: "signed_in"; session: StaffSession; me: StaffMe };

const LOADING: SessionState = { status: "loading" };
let state: SessionState = LOADING;
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: SessionState) {
  state = next;
  for (const l of listeners) l();
}

function refused(problem: Problem): SessionState {
  setCsrfToken(null);
  return problem.status === 401
    ? { status: "signed_out", ended: problem.code === "auth.session_revoked" }
    : { status: "unavailable", problem };
}

async function read(client: AdminClient): Promise<SessionState> {
  const session = await send(() => client.GET("/admin/v1/auth/session"));
  if (!session.ok) return refused(session.problem);
  const me = await send(() => client.GET("/admin/v1/me"));
  if (!me.ok) return refused(me.problem);
  setCsrfToken(session.data.csrf_token);
  return { status: "signed_in", session: session.data, me: me.data };
}

/** Asks the server who is signed in. Calls made while one is running share its answer. */
export function loadSession(client: AdminClient = adminClient()): Promise<void> {
  running ??= read(client)
    .then(set)
    .finally(() => {
      running = null;
    });
  return running;
}

/**
 * For the problem of any later request. A 401 other than the step-up means that the session is over:
 * the console asks for a sign-in and repeats nothing. True when that is what happened.
 */
export function sessionLost(problem: Problem): boolean {
  if (problem.status !== 401 || problem.code === "auth.step_up_required") return false;
  setCsrfToken(null);
  set({ status: "signed_out", ended: true });
  return true;
}

/** "Try again" on the page: shows the check again, then its answer. */
export function reloadSession(): void {
  if (running) return;
  set(LOADING);
  void loadSession();
}

export function useSession(): SessionState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => LOADING,
  );
}

/** Where the browser goes once the console's own session is over. */
export const SIGNED_OUT_PATH = "/auth/signed-out";

/** The identity provider's page: https, or plain http on this computer. */
function endSessionPage(value: string | null): string {
  if (value === null) return SIGNED_OUT_PATH;
  try {
    const { protocol, hostname } = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
    return protocol === "https:" || (protocol === "http:" && local) ? value : SIGNED_OUT_PATH;
  } catch {
    return SIGNED_OUT_PATH;
  }
}

/**
 * Signs out. Gives the page to open next, or the problem when the session may still be open.
 *
 * The request is safe to repeat: it ends this one session. After `auth.csrf_invalid` (a sign-in in
 * another tab changed the token) the session is read again and the request sent once more.
 */
export async function signOut(
  client: AdminClient = adminClient(),
): Promise<{ next: string } | { problem: Problem }> {
  const attempt = () => send(() => client.POST("/admin/v1/sessions/current/revoke"));
  let result = await attempt();
  if (!result.ok && result.problem.code === "auth.csrf_invalid") {
    const session = await send(() => client.GET("/admin/v1/auth/session"));
    if (session.ok) {
      setCsrfToken(session.data.csrf_token);
      result = await attempt();
    }
  }
  // 401: the session was already over, so there is nothing left to end here.
  if (!result.ok && result.problem.status !== 401) return { problem: result.problem };
  setCsrfToken(null);
  return { next: result.ok ? endSessionPage(result.data.end_session_url) : SIGNED_OUT_PATH };
}

/** Tests only: forget what this tab knows. */
export function resetSession(): void {
  running = null;
  setCsrfToken(null);
  set(LOADING);
}
