import type { Operation } from "../../api/operation";
import {
  body,
  flag,
  id,
  list,
  named,
  nullable,
  oneOf,
  page,
  record,
  text,
  time,
} from "../../api/schema";
import { action, colleague, grant, reason, role } from "../schemas";
const tag = "Approvals and reviews";
const state = oneOf(
  "proposed",
  "cooling_off",
  "approved",
  "executed",
  "cancelled",
  "rejected",
  "expired",
  "refused_no_independent_approver",
);
// The object that something is about. Its type says which ID it is.
const target = record({ type: text(40), id: text(200), label: nullable(text(200)) });
const tenant_id = nullable(id("tnt"));
export const approval = named(
  "Approval",
  record({
    id: id("apr"),
    kind: text(60),
    title: text(200),
    action,
    class: oneOf("routine", "A", "B", "C"),
    // single_operator: nobody else could decide, so it was held back and announced before it was done.
    mode: oneOf("dual", "single_operator"),
    // approved: decided, and the identity provider still has work to do.
    state,
    target,
    tenant_id,
    // The member of staff who would gain something by it.
    subject: nullable(colleague),
    changes: list(
      record({
        field: text(80),
        from: nullable(text(500)),
        to: nullable(text(500)),
      }),
      50,
    ),
    reason: text(500),
    requested_by: colleague,
    requested_role: role,
    requested_at: time,
    expires_at: time,
    held_until: nullable(time),
    decided_by: nullable(colleague),
    decided_role: nullable(role),
    decided_at: nullable(time),
    decision_reason: nullable(text(500)),
    closed_at: nullable(time),
    // Why it was closed without a decision, such as target_changed or requester_left.
    close_reason: nullable(text(60)),
    executed_at: nullable(time),
    // What you can do with it at this moment.
    can: list(oneOf("approve", "reject", "cancel"), 3),
  }),
);
const reads = { method: "GET", tag, access: "user", status: 200 } as const;
export const listApprovals = {
  ...reads,
  id: "listApprovals",
  path: "/admin/v1/approvals",
  summary: "List requests that somebody has to decide about",
  description:
    "Newest first. You see your own, those that your role decides about, and all of them when you oversee the platform. to_decide leaves out what you asked for yourself.",
  duty: "approval.read",
  paged: true,
  query: { state, view: oneOf("all", "mine", "to_decide") },
  response: page("ApprovalPage", approval),
} as const satisfies Operation;
export const getApproval = {
  ...reads,
  id: "getApproval",
  path: "/admin/v1/approvals/{approval_id}",
  summary: "Read a request",
  duty: "approval.read",
  params: { approval_id: id("apr") },
  response: approval,
} as const satisfies Operation;
const decides = {
  method: "POST",
  tag,
  access: "user",
  status: 200,
  idempotent: true,
  params: { approval_id: id("apr") },
  errors: ["approval.invalid"],
  response: approval,
} as const;
const comment = {
  ...text(500, 1),
  description: "Whoever asked reads it, and it stays in the audit trail.",
} as const;
export const approve = {
  ...decides,
  id: "approve",
  path: "/admin/v1/approvals/{approval_id}/approve",
  summary: "Approve a request",
  description:
    "The decision and the change are made together, or neither of them. Where the identity provider has work to do, that follows in the background: the request stays approved meanwhile, or for good if the work fails, and becomes executed once it is done. Everything is looked at again first: approval.invalid says that the request has lapsed, that whoever asked no longer may, or that what it is about has changed since. Your own request is refused with policy.separation_of_duties, and one that would give you something with policy.self_elevation.",
  duty: "approval.decide",
  body: body({ comment }, ["comment"]),
} as const satisfies Operation;
export const reject = {
  ...decides,
  id: "reject",
  path: "/admin/v1/approvals/{approval_id}/reject",
  summary: "Reject a request",
  duty: "approval.decide",
  body: body({ reason }),
} as const satisfies Operation;
export const cancel = {
  ...decides,
  id: "cancel",
  path: "/admin/v1/approvals/{approval_id}/cancel",
  summary: "Withdraw a request",
  description:
    "Your own request. A change that somebody makes alone can be stopped while it is held back by everybody whose role could ask for the same.",
  // An auditor can ask for an export, so they can take that back.
  duty: ["approval.decide", "audit.export"],
  body: body({ comment }, ["comment"]),
} as const satisfies Operation;
const review = named(
  "Review",
  record({
    id: id("rvw"),
    kind: oneOf(
      "protective_action",
      "single_operator",
      "emergency_access",
      "legal_delay",
      "exception",
      "recovery",
    ),
    action: text(80),
    target: record({ type: text(40), id: text(200) }),
    tenant_id,
    // The entry of the audit trail that says what was done.
    audit_id: id("pae"),
    approval_id: nullable(id("apr")),
    // Nobody for a ceremony.
    actor: nullable(colleague),
    created_at: time,
    reviewed_by: nullable(colleague),
    reviewed_at: nullable(time),
    result: nullable(oneOf("in_order", "follow_up")),
    note: nullable(text(500)),
    can_complete: flag,
  }),
);
export const listReviews = {
  ...reads,
  id: "listReviews",
  path: "/admin/v1/reviews",
  summary: "List what somebody else has to look at afterwards",
  description:
    "Protective actions, everything that one person did alone, emergency access and what a ceremony did. An item leaves the list only when somebody other than its actor has reviewed it.",
  duty: "review.read",
  paged: true,
  query: { state: oneOf("open", "completed") },
  response: page("ReviewPage", review),
} as const satisfies Operation;
export const completeReview = {
  method: "POST",
  tag,
  access: "user",
  status: 200,
  idempotent: true,
  id: "completeReview",
  path: "/admin/v1/reviews/{review_id}/complete",
  summary: "Review something that was done",
  description:
    "follow_up says that something remains to be done, and the note says what. Reviewing what you did yourself is refused with policy.separation_of_duties.",
  duty: "review.complete",
  params: { review_id: id("rvw") },
  body: body({ result: oneOf("in_order", "follow_up"), note: reason }),
  response: review,
} as const satisfies Operation;
export const reviewAccess = {
  ...reads,
  id: "listStaffAccess",
  path: "/admin/v1/access-review",
  summary: "Review who holds which role",
  description:
    "Every role that counts at this moment, with who gave it and who agreed. The marks point at what deserves a look: exception is a role from a ceremony, held_together is a pair that is otherwise kept apart, ends_soon is a role that runs out within 14 days.",
  duty: "staff.read",
  paged: true,
  response: page(
    "StaffAccessPage",
    named(
      "StaffAccess",
      record({
        grant,
        staff: colleague,
        status: oneOf("active", "suspended"),
        granted_by: nullable(colleague),
        approved_by: nullable(colleague),
        reason: text(500),
        last_signed_in_at: nullable(time),
        marks: list(
          oneOf("exception", "held_together", "never_signed_in", "suspended", "ends_soon"),
          5,
        ),
      }),
    ),
  ),
} as const satisfies Operation;
export const approvalOperations = [
  listApprovals,
  getApproval,
  approve,
  reject,
  cancel,
  listReviews,
  completeReview,
  reviewAccess,
] as const;
