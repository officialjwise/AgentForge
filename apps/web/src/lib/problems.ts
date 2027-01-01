/**
 * State S7: one mapping from every `Problem.code` and `reason` of the control-plane contract to a
 * screen state and its wording. Screens branch on the code, never on `title` or `detail` text; the
 * reason only refines the wording. The lists mirror `packages/contracts/errors/error-codes.v1.json`
 * and the `Problem` schema on `main`; tests/unit/problems.test.ts fails when they drift. Nothing
 * here imports preview code, so the integrated build uses it as it is at 3D-4.
 */

export const PROBLEM_CODES = [
  "request.malformed",
  "request.validation_failed",
  "request.too_large",
  "request.unsupported_media_type",
  "auth.unauthenticated",
  "auth.forbidden",
  "auth.session_revoked",
  "auth.step_up_required",
  "auth.csrf_invalid",
  "tenant.suspended",
  "resource.not_found",
  "resource.conflict",
  "precondition.required",
  "precondition.failed",
  "idempotency.key_reused",
  "idempotency.in_progress",
  "rate_limit.exceeded",
  "quota.exceeded",
  "spend_limit.reached",
  "entitlement.required",
  "entitlement.limit_reached",
  "policy.denied",
  "policy.separation_of_duties",
  "policy.self_elevation",
  "approval.required",
  "approval.invalid",
  "backend.unavailable",
  "evidence.store_unavailable",
  "dependency.unavailable",
  "dependency.timeout",
  "service.unavailable",
  "internal.error",
] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

export const PROBLEM_REASONS = [
  "account_disabled",
  "address_reserved",
  "already_decided",
  "already_invited",
  "already_member",
  "already_voted",
  "archived",
  "case_closed",
  "content_unavailable",
  "current_session",
  "email_unverified",
  "exceeds_restriction",
  "feature_off",
  "historical_evidence",
  "invitation_account_mismatch",
  "last_owner",
  "lead_left",
  "locked",
  "maintenance",
  "personal_owner_present",
  "personal_workspace",
  "personal_workspace_exists",
  "request_changed",
  "request_expired",
  "request_over",
  "requester_left",
  "scope_changed",
  "scope_not_permitted",
  "sign_in_again",
] as const;
export type ProblemReason = (typeof PROBLEM_REASONS)[number];

/** The `Problem` body as the contract defines it. `code` and `reason` may hold values added later. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  retryable: boolean;
  correlation_id: string;
  reason?: string;
  failed?: string[];
  errors?: { pointer: string; code: string }[];
}

/**
 * What a screen does with a refusal.
 * - `fields`: show each error beside its field.
 * - `sign_in`: the session has ended; sign in again, keeping the return address.
 * - `step_up`: state S1, confirm it's you, then send the same request again.
 * - `reload`: state S6 (or a stale page), reload to see the current version first.
 * - `suspended`: state S3.
 * - `limit`: state S10, the plan or a limit has no room; no retry.
 * - `wait`: retry later, after `Retry-After` when it is given.
 * - `unavailable`: state S9 for evidence, otherwise a service that is down; retry later. Never "empty".
 * - `refused`: a rule or a role says no; no retry.
 * - `not_found`, `conflict`, `approval`: as named.
 * - `fault`: our fault, not the person's; offer the reference.
 */
export type ProblemState =
  | "fields"
  | "sign_in"
  | "step_up"
  | "reload"
  | "suspended"
  | "limit"
  | "wait"
  | "unavailable"
  | "refused"
  | "not_found"
  | "conflict"
  | "approval"
  | "fault";

interface CodeView {
  state: ProblemState;
  title: string;
  message: string;
}

const FAULT = "This is a fault in AgentForge, not something you did.";

const CODES: Record<ProblemCode, CodeView> = {
  "request.malformed": { state: "fault", title: "Something went wrong", message: FAULT },
  "request.validation_failed": {
    state: "fields",
    title: "Check the highlighted fields",
    message: "Some values can't be accepted. Each one says why.",
  },
  "request.too_large": {
    state: "refused",
    title: "Too large to send",
    message: "Make it smaller and try again.",
  },
  "request.unsupported_media_type": {
    state: "fault",
    title: "Something went wrong",
    message: FAULT,
  },
  "auth.unauthenticated": {
    state: "sign_in",
    title: "You’re signed out",
    message: "Sign in again to continue. You come back to this page.",
  },
  "auth.forbidden": {
    state: "refused",
    title: "You can’t do this",
    message: "Your role in this organization doesn’t allow it.",
  },
  "auth.session_revoked": {
    state: "sign_in",
    title: "This session has ended",
    message: "It was signed out, here or from another device. Sign in again to continue.",
  },
  "auth.step_up_required": {
    state: "step_up",
    title: "Confirm it’s you",
    message:
      "This needs a recent second factor. Confirm it at the sign-in page; the request is then sent once more.",
  },
  "auth.csrf_invalid": {
    state: "reload",
    title: "This page is out of date",
    message: "Reload it and try again. Nothing was changed.",
  },
  "tenant.suspended": {
    state: "suspended",
    title: "This organization is suspended",
    message: "Nothing in it can be opened or changed while it is suspended.",
  },
  "resource.not_found": {
    state: "not_found",
    title: "Not found",
    message: "It isn’t here any more, or it belongs to an organization you are not viewing.",
  },
  "resource.conflict": {
    state: "conflict",
    title: "This conflicts with what is there",
    message: "Something already exists or has changed in a way that rules this out.",
  },
  "precondition.required": { state: "fault", title: "Something went wrong", message: FAULT },
  "precondition.failed": {
    state: "reload",
    title: "Changed by someone else",
    message:
      "It changed after you opened it. Reload to see the current version; your change was not saved.",
  },
  "idempotency.key_reused": { state: "fault", title: "Something went wrong", message: FAULT },
  "idempotency.in_progress": {
    state: "wait",
    title: "Still in progress",
    message: "The same request is still being handled. Wait a moment before trying again.",
  },
  "rate_limit.exceeded": {
    state: "wait",
    title: "Too many requests",
    message: "Wait a moment, then try again.",
  },
  "quota.exceeded": {
    state: "limit",
    title: "Quota reached",
    message: "This organization has used its quota for now.",
  },
  "spend_limit.reached": {
    state: "limit",
    title: "Spending limit reached",
    message:
      "The organization’s spending limit has been reached. An owner or billing admin can review it.",
  },
  "entitlement.required": {
    state: "limit",
    title: "Not in your plan",
    message: "The organization’s plan doesn’t include this.",
  },
  "entitlement.limit_reached": {
    state: "limit",
    title: "Your plan has no room for another one",
    message: "Remove one, or ask an owner or billing admin about the plan.",
  },
  "policy.denied": {
    state: "refused",
    title: "Not allowed here",
    message: "A rule of this organization or of the platform doesn’t allow it.",
  },
  "policy.separation_of_duties": {
    state: "refused",
    title: "Someone else decides this",
    message: "The person who asked, or who is affected, can’t also decide.",
  },
  "policy.self_elevation": {
    state: "refused",
    title: "You can’t raise your own access",
    message: "Another person with the right role has to do it.",
  },
  "approval.required": {
    state: "approval",
    title: "Needs an approval",
    message: "This waits until a person with the right role approves it.",
  },
  "approval.invalid": {
    state: "refused",
    title: "The approval no longer applies",
    message: "It was for a different or earlier version of this action. Ask for a new approval.",
  },
  "backend.unavailable": {
    state: "unavailable",
    title: "The execution backend isn’t reachable",
    message: "Try again in a moment. Nothing was started.",
  },
  "evidence.store_unavailable": {
    state: "unavailable",
    title: "The evidence store isn’t available",
    message:
      "Nothing can be said about the evidence right now. That doesn’t mean there is none. Try again later.",
  },
  "dependency.unavailable": {
    state: "unavailable",
    title: "A service didn’t answer",
    message: "A service AgentForge relies on isn’t available. Try again in a moment.",
  },
  "dependency.timeout": {
    state: "unavailable",
    title: "A service didn’t answer in time",
    message: "Try again in a moment. If it changed something, the page shows it after a reload.",
  },
  "service.unavailable": {
    state: "unavailable",
    title: "AgentForge is unavailable for a moment",
    message: "Try again shortly.",
  },
  "internal.error": { state: "fault", title: "Something went wrong", message: FAULT },
};

/** Wording a reason adds; the state can change where the reason settles what to do next. */
const REASONS: Record<ProblemReason, { message: string; state?: ProblemState }> = {
  account_disabled: { message: "This account is disabled.", state: "refused" },
  address_reserved: { message: "This address is reserved. Choose another." },
  already_decided: { message: "This has been decided already.", state: "reload" },
  already_invited: { message: "This person already has a pending invitation. Resend it instead." },
  already_member: { message: "This person is already a member." },
  already_voted: {
    message:
      "You have already agreed to this request. You can still refuse it while it is open or agreed.",
    state: "reload",
  },
  archived: { message: "This project is archived and read-only. Restore it first." },
  case_closed: { message: "This case is closed. Reopen it first." },
  content_unavailable: {
    message:
      "What was asked for can’t be shown, so nobody can agree to it. You can still refuse it.",
  },
  current_session: { message: "This is the session you are using. Sign out instead." },
  email_unverified: {
    message: "Confirm your email address first. The link is in the message we sent you.",
  },
  exceeds_restriction: { message: "The value is beyond what the platform allows." },
  feature_off: {
    message:
      "AgentForge has switched this off for everyone at the moment. It isn’t a setting of your organization.",
  },
  historical_evidence: {
    message:
      "This reaches back into the time of the personal workspace, which takes a case of its own.",
  },
  invitation_account_mismatch: {
    message:
      "This invitation is for a different email address. Sign in with that address to accept it.",
  },
  last_owner: {
    message: "An organization needs at least one owner. Make someone else owner first.",
  },
  lead_left: { message: "The case lead has left the organization. Ask again with a new lead." },
  locked: { message: "This setting is locked by a higher scope." },
  maintenance: {
    message:
      "Changes are paused for maintenance. You can still read everything; try the change again later.",
  },
  personal_owner_present: {
    message: "The person whose personal workspace it was is still a member: only they can ask.",
  },
  personal_workspace: {
    message: "A personal workspace has you alone. This needs an organization.",
  },
  personal_workspace_exists: {
    message: "Another account with this email address already has a personal workspace.",
  },
  request_changed: {
    message: "This isn’t the request you were shown. Reload it and read it again.",
    state: "reload",
  },
  request_expired: { message: "This request expired before anyone decided it. Ask again." },
  request_over: {
    message:
      "This request is over: its run has ended, or the step or the rules have changed. Nobody can agree to it or refuse it any more.",
    state: "reload",
  },
  requester_left: { message: "The person who asked has left the organization." },
  scope_changed: { message: "The case’s scope changed after you read it.", state: "reload" },
  scope_not_permitted: { message: "This can’t be changed at this level." },
  sign_in_again: {
    message: "Sign in again to continue; the request is then sent once more.",
    state: "step_up",
  },
};

export interface ProblemView {
  state: ProblemState;
  title: string;
  message: string;
  /** Whether trying again later may work, as the server says (`retryable`). */
  retryLater: boolean;
  /** For `step_up`: a fresh sign-in (`prompt=login`) or a second factor (`acr=mfa`). */
  stepUp?: "sign_in_again" | "mfa";
  /** Seconds from `Retry-After`, when the response gave it. */
  retryAfter?: number;
  /** Shown as a reference so support can find the request; never a secret. */
  reference: string | null;
  /** Field errors for `fields`, by JSON pointer. */
  fields: { pointer: string; code: string }[];
}

const isCode = (c: string): c is ProblemCode => (PROBLEM_CODES as readonly string[]).includes(c);
const isReason = (r: string | undefined): r is ProblemReason =>
  r !== undefined && (PROBLEM_REASONS as readonly string[]).includes(r);

/**
 * Maps a refusal to what the screen shows. Codes and reasons added later fall back safely. An answer
 * that is not a problem document has no code (src/api/problem-response.ts): status 0 (no answer at
 * all) and 5xx show "unavailable", 429 shows "wait", anything else "refused".
 */
export function describeProblem(p: Problem, retryAfter?: number): ProblemView {
  const base: CodeView = isCode(p.code)
    ? CODES[p.code]
    : p.status >= 500 || p.status === 0
      ? { state: "unavailable", title: "Something went wrong", message: "Try again in a moment." }
      : p.status === 429
        ? CODES["rate_limit.exceeded"]
        : { state: "refused", title: "This can’t be done", message: "The request was refused." };
  const reason = isReason(p.reason) ? REASONS[p.reason] : null;
  const state = reason?.state ?? base.state;
  return {
    state,
    title: base.title,
    message: reason ? reason.message : base.message,
    retryLater: p.retryable,
    stepUp:
      state === "step_up" ? (p.reason === "sign_in_again" ? "sign_in_again" : "mfa") : undefined,
    retryAfter: p.retryable && retryAfter !== undefined && retryAfter > 0 ? retryAfter : undefined,
    reference: p.correlation_id || null,
    fields: state === "fields" ? (p.errors ?? []) : [],
  };
}
