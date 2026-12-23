import type { Operation } from "../../api/operation";
import {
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
import { suffix } from "../../common/ids";
const tag = "Audit";
const org = { org_id: id("org") } as const;
// A 64-bit number, so it travels as text.
const sequence = { type: "string", pattern: "^[1-9][0-9]{0,17}$", maxLength: 18 } as const;
const label = { type: "string", maxLength: 255 } as const;
export const listAuditEvents = {
  id: "listAuditEvents",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/audit-events",
  tag,
  summary: "List what happened in an organization",
  description:
    "The newest first: every consequential action and every refused one, also what the platform did here: actor.type is platform then, and support.read finds what support has read. action takes a full name or the part before a dot, so member finds member.removed. from is included, to is not.",
  access: "principal",
  action: "audit.read",
  status: 200,
  params: org,
  query: {
    outcome: oneOf("allowed", "denied"),
    action: { type: "string", pattern: "^[a-z_]+(\\.[a-z_]+)*$", maxLength: 60 },
    actor_id: { type: "string", pattern: "^(usr|svc|stf)_" + suffix + "$" },
    target_id: text(200),
    from: time,
    to: time,
  },
  paged: true,
  response: page(
    "AuditEventPage",
    named(
      "AuditEvent",
      record({
        sequence,
        occurred_at: time,
        action: label,
        outcome: oneOf("allowed", "denied"),
        actor: record({
          // Null on entries from before the kind of caller was recorded.
          // platform: somebody who works for AgentForge.
          type: nullable(oneOf("user", "service", "system", "platform")),
          id: label,
          // The current name, or null when there is none.
          name: nullable(text(200)),
        }),
        // The application the caller used, and a reference to the session that reveals nothing.
        client_id: nullable(label),
        session_ref: nullable(label),
        target: record({ type: label, id: label }),
        details: { type: "object", additionalProperties: true },
        reason_code: nullable(label),
        policy_version: nullable(label),
        decision_id: nullable(label),
        correlation_id: label,
        entry_hash: hash,
        // Null on the first entry only.
        previous_hash: nullable(hash),
      }),
    ),
  ),
} as const satisfies Operation;
const link = record({ sequence, entry_hash: hash });
export const verifyAuditEvents = {
  id: "verifyAuditEvents",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/audit-events/verification",
  tag,
  summary: "Check that the audit trail is whole",
  description:
    "Recomputes the chain of hashes from the oldest entry on, or from the entry named by after and after_hash. Keep the head of an answer and pass it later: a trail that was cut or rewritten since then no longer contains it. When complete is false, go on from last.",
  access: "principal",
  action: "audit.read",
  status: 200,
  params: org,
  query: {
    after: sequence,
    after_hash: hash,
    limit: { ...integer(1, 1000), default: 1000 },
  },
  response: named(
    "AuditVerification",
    record({
      valid: flag,
      checked: integer(0, 1000),
      // The last entry of this check, to go on from.
      last: nullable(link),
      first_invalid_sequence: nullable(sequence),
      // Whether the check reached the newest entry.
      complete: flag,
      head: nullable(link),
    }),
  ),
} as const satisfies Operation;
export const auditOperations = [listAuditEvents, verifyAuditEvents] as const;
