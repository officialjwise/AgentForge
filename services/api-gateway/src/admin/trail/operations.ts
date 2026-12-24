import type { Operation } from "../../api/operation";
import {
  body,
  flag,
  hash,
  id,
  integer,
  named,
  nullable,
  oneOf,
  page,
  record,
  text,
  time,
} from "../../api/schema";
import { colleague, reason, settled } from "../schemas";
import { exported, longest, sequence } from "./document";
const tag = "Administrative audit";
const label = { type: "string", maxLength: 255 } as const;
const outcome = oneOf(
  "allowed",
  "denied",
  "proposed",
  "held",
  "approved",
  "rejected",
  "cancelled",
  "expired",
  "failed",
);
const entry = named(
  "PlatformAuditEntry",
  record({
    id: id("pae"),
    sequence,
    occurred_at: time,
    // unknown: an account that is no member of staff.
    actor_type: oneOf("staff", "system", "ceremony", "unknown"),
    actor_id: label,
    // What they are called now. The trail itself keeps no names.
    actor_name: nullable(text(200)),
    // The role that allowed it. None for a refusal.
    role: nullable(label),
    session_ref: nullable(label),
    authenticated_at: nullable(time),
    acr: nullable(label),
    action: label,
    class: nullable(label),
    outcome,
    code: nullable(label),
    policy_version: nullable(label),
    target_type: label,
    target_id: label,
    tenant_id: nullable(id("tnt")),
    // The approval, the review or the support access behind it.
    authority: nullable(label),
    reason: nullable(text(500)),
    details: { type: "object", additionalProperties: true },
    correlation_id: label,
    entry_hash: hash,
    // Null on the first entry only.
    previous_hash: nullable(hash),
  }),
);
const reads = { method: "GET", tag, access: "user", status: 200 } as const;
export const listEntries = {
  ...reads,
  id: "listPlatformAuditEntries",
  path: "/admin/v1/audit/entries",
  summary: "List what staff decided and did",
  description:
    "The newest first: every decision, allowed or refused, and everything the platform did by itself. Owners, security and auditors see all of it, everybody else what they did themselves. action takes a full name or the part before a dot. from is included, to is not.",
  duty: "audit.read",
  query: {
    action: { type: "string", pattern: "^[a-z_]+(\\.[a-z_]+)*$", maxLength: 80 },
    outcome,
    actor_id: { type: "string", pattern: "^[a-z0-9_-]+$", maxLength: 80 },
    target_id: text(200),
    organization_id: id("org"),
    authority: { type: "string", pattern: "^(apr|rvw|sup|rcv)_[0-9a-z]{26}$", maxLength: 30 },
    from: time,
    to: time,
  },
  paged: true,
  response: page("PlatformAuditEntryPage", entry),
} as const satisfies Operation;
export const getEntry = {
  ...reads,
  id: "getPlatformAuditEntry",
  path: "/admin/v1/audit/entries/{audit_id}",
  summary: "Read an entry of the platform's trail",
  duty: "audit.read",
  params: { audit_id: id("pae") },
  response: entry,
} as const satisfies Operation;
const link = record({ sequence, entry_hash: hash });
export const verifyTrail = {
  ...reads,
  id: "verifyPlatformAuditTrail",
  path: "/admin/v1/audit/verification",
  summary: "Check that the platform's trail is whole",
  description:
    "Recomputes the chain of digests from the oldest entry on, or from the entry named by after and after_hash. When complete is false, go on from last. anchors compares the entries with the heads that were written outside of the database, as the database remembers them; the relay process compares the outside copy itself, and so does the check of an export.",
  duty: "audit.verify",
  query: { after: sequence, after_hash: hash, limit: { ...integer(1, 1000), default: 1000 } },
  response: named(
    "PlatformAuditVerification",
    record({
      valid: flag,
      checked: integer(0, 1000),
      last: nullable(link),
      first_invalid_sequence: nullable(sequence),
      complete: flag,
      head: nullable(link),
      anchors: record({
        // none: nothing was written outside yet about these entries.
        state: oneOf("none", "agree", "differ"),
        checked: integer(0, 1000),
        first_difference: nullable(sequence),
        last: nullable(record({ sequence, anchored_at: time })),
      }),
    }),
  ),
} as const satisfies Operation;
const governed = {
  method: "POST",
  tag,
  access: "user",
  status: 200,
  idempotent: true,
} as const;
export const requestExport = {
  ...governed,
  id: "requestPlatformAuditExport",
  path: "/admin/v1/audit/exports",
  summary: "Ask for an export of the trail",
  description: `Up to ${longest} entries that follow each other. Somebody else approves it. Without reasons and details the export carries their digests, and it can be checked all the same.`,
  duty: "audit.export",
  body: body({ first_sequence: sequence, last_sequence: sequence, with_reasons: flag, reason }),
  response: settled,
} as const satisfies Operation;
export const listExports = {
  ...reads,
  id: "listPlatformAuditExports",
  path: "/admin/v1/audit/exports",
  summary: "List the approved exports of the trail",
  duty: "audit.export",
  paged: true,
  response: page(
    "PlatformAuditExportPage",
    named(
      "PlatformAuditExportSummary",
      record({
        id: id("aex"),
        first_sequence: sequence,
        last_sequence: sequence,
        with_reasons: flag,
        requested_by: colleague,
        approval_id: id("apr"),
        approved_at: time,
        // After that it takes another request.
        expires_at: time,
        available: flag,
      }),
    ),
  ),
} as const satisfies Operation;
export const downloadExport = {
  ...reads,
  id: "downloadPlatformAuditExport",
  path: "/admin/v1/audit/exports/{export_id}",
  summary: "Download an export of the trail",
  description:
    "Possible for a day after the approval, with a recent second factor, and every download is an entry of the trail itself. Check the document with the command pnpm audit:verify, which needs neither the platform nor its database.",
  duty: "audit.export",
  params: { export_id: id("aex") },
  errors: ["auth.step_up_required", "approval.invalid"],
  response: exported,
} as const satisfies Operation;
const finding_id = id("fnd");
const finding = named(
  "PlatformFinding",
  record({
    id: finding_id,
    // chain_broken: an entry was changed or is missing. anchor_differs: the copy outside says something
    // else. anchor_overdue: nothing can be written outside. record_missing: a customer's trail lacks what
    // the platform did. record_overdue: it has waited for more than ten minutes to get there.
    // factor_unknown: a member of staff has a second factor that nobody asked for. provider_work_failed:
    // the identity provider did not do what was decided. customer_not_told: nobody of the organization
    // could be told of an emergency access.
    kind: oneOf(
      "chain_broken",
      "anchor_differs",
      "anchor_overdue",
      "record_missing",
      "record_overdue",
      "factor_unknown",
      "provider_work_failed",
      "customer_not_told",
    ),
    target_id: label,
    found_at: time,
    closed_at: nullable(time),
    details: { type: "object", additionalProperties: true },
  }),
);
export const listFindings = {
  ...reads,
  id: "listPlatformFindings",
  path: "/admin/v1/audit/findings",
  summary: "List what does not fit together",
  description:
    "The relay process compares every minute: the newest entry of the trail and a stretch of the older ones with their copies outside, what was decided about customers with what stands in their trails, and every hour the second factors of staff with what was asked for. What was only late closes by itself once it is done, and so does customer_not_told as soon as somebody of the organization was told.",
  duty: "audit.verify",
  query: { state: oneOf("open", "closed") },
  paged: true,
  response: page("PlatformFindingPage", finding),
} as const satisfies Operation;
export const closeFinding = {
  ...governed,
  id: "closePlatformFinding",
  path: "/admin/v1/audit/findings/{finding_id}/close",
  summary: "Close a finding after looking into it",
  description:
    "Something that was changed or lost is not reported again after that, unless it changes once more. What is only late is reported again as long as it waits. Closing what was found about yourself is refused with policy.separation_of_duties.",
  duty: "review.complete",
  params: { finding_id },
  body: body({ note: reason }),
  response: finding,
} as const satisfies Operation;
export const trailOperations = [
  listEntries,
  getEntry,
  verifyTrail,
  requestExport,
  listExports,
  downloadExport,
  listFindings,
  closeFinding,
] as const;
