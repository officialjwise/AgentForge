import { limits } from "../../config/config";
import type { Operation } from "../../api/operation";
import {
  body,
  change,
  email,
  flag,
  hash,
  id,
  integer,
  list,
  named,
  note,
  nullable,
  oneOf,
  page,
  pageInfo,
  person,
  record,
  revision,
  set,
  text,
  time,
  type Schema,
} from "../../api/schema";
import { evidenceRecord, evidenceSummary, eventType, sourceId } from "./envelope";
const cases = "Cases",
  evidence = "Evidence",
  exports_ = "Evidence exports";
const org = { org_id: id("org") } as const;
const inCase = { ...org, case_id: id("case") } as const;
const evidenceId = id("evd");
const reason = text(512);
// The roles that people give each other in a case.
export const caseRole = oneOf("case_lead", "case_investigator", "case_viewer");
// The roles that people have. Nobody gives the last one: it belongs to the owner of a personal
// workspace, in the cases of that workspace.
const heldRole = oneOf("case_lead", "case_investigator", "case_viewer", "case_personal");
// Why a case may look at evidence. It is part of every request the evidence store records.
export const purpose = oneOf(
  "incident_investigation",
  "policy_review",
  "compliance_audit",
  "legal_matter",
  "operational_analysis",
  "exercise",
);
// A bound that would silently lose digits is refused: it decides which evidence is inside.
const moment = {
  type: "string",
  format: "date-time",
  pattern: "^[^.]*([.][0-9]{1,3})?(Z|[+-][0-9]{2}:[0-9]{2})$",
  maxLength: 35,
} as const;
const range = { first_evidence_id: evidenceId, last_evidence_id: evidenceId } as const;
const terms = {
  purpose,
  source_ids: set(sourceId, limits.caseSources, 1),
  // By the time the evidence store received a record. The first bound is included, the second not.
  ingested_from: nullable(moment),
  ingested_until: nullable(moment),
  // Only these records, as runs of IDs. One record is a run from itself to itself.
  evidence_ranges: nullable({
    ...list(body(range), limits.evidenceRanges),
    minItems: 1,
  }),
} as const;
const open = ["ingested_from", "ingested_until", "evidence_ranges"] as const;
export const scopeInput = named("CaseScopeInput", body(terms, open));
const scopeFields = {
  revision,
  // The state of the case that this revision began.
  status: oneOf("open", "closed"),
  purpose,
  source_ids: list(sourceId, 256),
  ingested_from: nullable(time),
  ingested_until: nullable(time),
  evidence_ranges: nullable(list(record(range), 256)),
  reason: nullable(reason),
  changed_by: person,
  changed_at: time,
} as const;
export const caseScope = named("CaseScope", record(scopeFields));
const summary = {
  id: id("case"),
  title: text(200),
  status: oneOf("open", "closed"),
  purpose,
  revision,
  // Your own role in the case. Null for a security administrator who is not a member.
  role: nullable(heldRole),
  permissions: list({ type: "string", maxLength: 60 } as const, 200),
  policy_version: { type: "string", maxLength: 40 },
  member_count: integer(0, 1000000),
  // Whether the evidence store has confirmed the current scope, and in a personal workspace also that every
  // source of it belongs there. It gives out nothing before.
  scope_confirmed: flag,
  created_by: person,
  created_at: time,
  updated_at: time,
  closed_at: nullable(time),
} as const;
export const caseSummary = named("CaseSummary", record(summary));
export const caseView = named(
  "Case",
  record({
    ...summary,
    description: note(4000),
    scope: caseScope,
    // Only right after opening a case that reaches back into the time when the organization was
    // somebody's personal workspace: it is closed to everybody until its handover is approved.
    awaiting_handover: flag,
  }),
);
export const createCase = {
  id: "createCase",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/cases",
  tag: cases,
  summary: "Open a case",
  description:
    "Opening a case does not make you a member of it: a security administrator adds the people who work on it, and nobody can add themselves. In a personal workspace you get the limited role case_personal, the scope begins with the workspace, and evidence_ranges is refused. In an organization that was a personal workspace a scope without ingested_from begins with the conversion; one that begins earlier makes a case that stays closed until its handover is approved, and the person whose workspace it was sees its title and scope. The title and the description are never copied into the audit trail.",
  access: "user",
  action: "case.create",
  status: 201,
  exclusive: true,
  params: org,
  body: named(
    "CreateCase",
    body({ title: text(200), description: note(4000), scope: scopeInput }, ["description"]),
  ),
  response: caseView,
  idempotent: true,
  errors: ["entitlement.required", "entitlement.limit_reached", "quota.exceeded"],
} as const satisfies Operation;
export const listCases = {
  id: "listCases",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases",
  tag: cases,
  summary: "List cases",
  description:
    "The cases you have a role in. Security administrators see every case. Someone without either is refused.",
  access: "user",
  action: "case.read",
  anyCase: true,
  status: 200,
  params: org,
  query: { q: text(100), status: summary.status },
  paged: true,
  response: page("CasePage", caseSummary),
} as const satisfies Operation;
export const getCase = {
  id: "getCase",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}",
  tag: cases,
  summary: "Read a case, its scope and what you may do in it",
  description:
    "Someone who may not read the case gets the same answer as for a case that does not exist.",
  access: "user",
  action: "case.read",
  status: 200,
  params: inCase,
  response: caseView,
} as const satisfies Operation;
export const updateCase = {
  id: "updateCase",
  method: "PATCH",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}",
  tag: cases,
  summary: "Change the title or description of a case",
  access: "user",
  action: "case.update",
  status: 200,
  params: inCase,
  body: named("UpdateCase", change({ title: text(200), description: note(4000) })),
  response: caseView,
  revision: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
const decision = named("CaseDecision", body({ reason }));
export const closeCase = {
  id: "closeCase",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/close",
  tag: cases,
  summary: "Close a case",
  description:
    "No evidence can be read, verified or exported from a closed case, and open export requests lapse. The case, its members and the record of custody stay readable.",
  access: "user",
  action: "case.update",
  status: 200,
  params: inCase,
  body: decision,
  response: caseView,
  idempotent: true,
} as const satisfies Operation;
export const reopenCase = {
  id: "reopenCase",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/reopen",
  tag: cases,
  summary: "Reopen a closed case",
  description:
    "Evidence becomes readable again under the scope the case had, so this needs the permission to change the scope. The case counts again from then on, so the plan needs room for it.",
  access: "user",
  action: "case.scope.update",
  status: 200,
  exclusive: true,
  params: inCase,
  body: decision,
  response: caseView,
  idempotent: true,
  errors: ["entitlement.required", "entitlement.limit_reached"],
} as const satisfies Operation;
export const changeCaseScope = {
  id: "changeCaseScope",
  method: "PUT",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/scope",
  tag: cases,
  summary: "Change what a case may look at",
  description:
    "Send the revision of the scope you read in If-Match. Evidence stays unavailable until the evidence store has confirmed the new scope, and open export requests lapse. No change can reach back into the time when the organization was a personal workspace (historical_evidence): that takes a case of its own.",
  access: "user",
  action: "case.scope.update",
  status: 200,
  params: inCase,
  body: named("ChangeCaseScope", body({ ...terms, reason }, open)),
  response: caseScope,
  revision: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
export const listCaseScopeRevisions = {
  id: "listCaseScopeRevisions",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/scope/revisions",
  tag: cases,
  summary: "List every scope a case has had",
  description: "The newest first. Closing and reopening a case are revisions too.",
  access: "user",
  action: "case.read",
  status: 200,
  params: inCase,
  paged: true,
  response: page("CaseScopePage", caseScope),
} as const satisfies Operation;
export const caseMember = named(
  "CaseMember",
  record({
    user_id: id("usr"),
    name: nullable(text(200)),
    email: nullable(email),
    role: heldRole,
    granted_at: time,
    revision,
  }),
);
export const listCaseMembers = {
  id: "listCaseMembers",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/members",
  tag: cases,
  summary: "List the members of a case",
  access: "user",
  action: "case.member.read",
  status: 200,
  params: inCase,
  paged: true,
  response: page("CaseMemberPage", caseMember),
} as const satisfies Operation;
const memberOf = { ...inCase, user_id: id("usr") } as const;
export const setCaseMember = {
  id: "setCaseMember",
  method: "PUT",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/members/{user_id}",
  tag: cases,
  summary: "Add someone to a case or change their role",
  description:
    "The person must belong to the organization. You cannot add yourself or change your own role.",
  access: "user",
  action: "case.member.manage",
  status: 200,
  exclusive: true,
  params: memberOf,
  body: named("SetCaseMember", body({ role: caseRole })),
  response: caseMember,
  errors: ["policy.self_elevation", "quota.exceeded"],
} as const satisfies Operation;
export const removeCaseMember = {
  id: "removeCaseMember",
  method: "DELETE",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/members/{user_id}",
  tag: cases,
  summary: "Remove someone from a case",
  access: "user",
  action: "case.member.manage",
  status: 204,
  exclusive: true,
  params: memberOf,
  errors: ["policy.self_elevation"],
} as const satisfies Operation;

// Reading evidence. Every one of these requests is written down before the evidence store is asked,
// and nothing is shown before the outcome is written down as well.
const recorded =
  " Every request is recorded with its outcome. 503 evidence.store_unavailable means that nothing can be said about the evidence, never that there is none.";
const reading = ["resource.conflict", "evidence.store_unavailable"] as const;
// The evidence store's own place in the list travels inside ours.
const paged = { cursor: { type: "string", maxLength: 2048 } } as const;
// No list says of itself that it is complete until the store reports gaps and losses with it.
const completeness = oneOf("not_reported");
// How many records of this page are left out, because they may be from the time when the organization
// was somebody's personal workspace.
const withheld = integer(0, 100);
const evidencePage = <const S extends Schema>(name: string, item: S) =>
  named(name, record({ data: list(item), withheld, page: pageInfo, completeness }));
export const listEvidence = {
  id: "listEvidence",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/evidence",
  tag: evidence,
  summary: "List the evidence a case may look at",
  description:
    "In the order the evidence store received it. A page can be shorter than its limit; only has_more tells whether another follows. In an organization that was a personal workspace, a case that was not handed over leaves out every record that may be from that time and says how many in `withheld`." +
    recorded,
  access: "user",
  action: "evidence.read_metadata",
  status: 200,
  params: inCase,
  query: {
    source_id: sourceId,
    event_type: eventType,
    ingested_from: moment,
    ingested_until: moment,
    ...paged,
  },
  paged: true,
  response: evidencePage("EvidencePage", evidenceSummary),
  errors: reading,
} as const satisfies Operation;
const one = { ...inCase, evidence_id: evidenceId } as const;
export const getEvidence = {
  id: "getEvidence",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/evidence/{evidence_id}",
  tag: evidence,
  summary: "Read one evidence record",
  description:
    "Everything recorded about it except the raw object. Null means unknown. Evidence outside the scope of the case looks like evidence that does not exist." +
    recorded,
  access: "user",
  action: "evidence.read_metadata",
  status: 200,
  params: one,
  response: evidenceRecord,
  errors: reading,
} as const satisfies Operation;
export const getRawEvidence = {
  id: "getRawEvidence",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/evidence/{evidence_id}/raw",
  tag: evidence,
  summary: "Read the reference to the raw object of an evidence record",
  description:
    "The reference, not the object. It needs a second factor from the last minutes, however the reading itself is allowed." +
    recorded,
  access: "user",
  action: "evidence.read_raw",
  fresh: true,
  status: 200,
  params: one,
  response: named(
    "RawEvidence",
    record({
      evidence_id: evidenceId,
      // Null when no raw object was kept.
      raw_object_ref: nullable({ type: "string", minLength: 1, maxLength: 1024 } as const),
    }),
  ),
  errors: reading,
} as const satisfies Operation;
const label = { type: "string", pattern: "^[a-z][a-z0-9_]{0,63}$" } as const;
export const listTimeline = {
  id: "listTimeline",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/timeline",
  tag: evidence,
  summary: "Read the evidence of a case as a timeline",
  description:
    "One order that agrees with the evidence, which need not be the only one. The evidence store does not produce timelines yet, so this operation answers 503 and its answer may still change." +
    recorded,
  access: "user",
  action: "evidence.read_metadata",
  provisional: true,
  status: 200,
  params: inCase,
  query: paged,
  paged: true,
  response: record({
    data: list(
      record({
        // evidence, or what the timeline says about itself, such as gap or coverage_change.
        kind: label,
        evidence_id: nullable(evidenceId),
        source_id: nullable(sourceId),
        event_type: nullable(eventType),
        // Entries of one lane share a clock, so their order is certain.
        lane: nullable(text(200)),
        // When it happened, as far as the clocks allow. Null where there is no bound.
        earliest: nullable(time),
        latest: nullable(time),
        time_basis: nullable(label),
        // What proves that it came after the entry before it. Null when nothing does.
        order_basis: nullable(label),
        // Entries of one group may have happened in any order.
        unordered_group: nullable(integer(1, 2147483647)),
      }),
    ),
    withheld,
    page: pageInfo,
    completeness,
  }),
  errors: reading,
} as const satisfies Operation;
export const listCustody = {
  id: "listCustody",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/custody",
  tag: evidence,
  summary: "Read the custody records of a case or of one evidence record",
  description:
    "As the evidence store keeps them. Without evidence_id this is the history of the case and not the full chain of custody of any record in it. It stays readable when the case is closed. The evidence store does not produce it yet, so this operation answers 503 and its answer may still change." +
    recorded,
  access: "user",
  action: "evidence.read_metadata",
  provisional: true,
  status: 200,
  params: inCase,
  query: { evidence_id: evidenceId, ...paged },
  paged: true,
  response: record({
    data: list(
      record({
        id: text(40),
        recorded_at: time,
        action: label,
        phase: nullable(label),
        actor: record({ type: label, id: text(80) }),
        access_id: nullable(text(40)),
        purpose: nullable(label),
        reason: nullable(reason),
        // Null when the number could say something about evidence outside the case.
        evidence_count: nullable(integer(0, Number.MAX_SAFE_INTEGER)),
        entry_hash: hash,
      }),
    ),
    page: pageInfo,
  }),
  errors: reading,
} as const satisfies Operation;

const some = { ...set(evidenceId, 100, 1) } as const;
const amount = integer(0, Number.MAX_SAFE_INTEGER);
export const verification = named(
  "Verification",
  record({
    id: id("vrf"),
    // failed: there is no result. It says nothing about the evidence.
    status: oneOf("running", "completed", "failed"),
    scope_revision: revision,
    // Null: everything in the scope of the case.
    evidence_ids: nullable(list(evidenceId)),
    // pass: the records agree with each other and with the trusted keys. It does not say that a
    // source told the truth or left nothing out. incomplete: something could not be checked.
    verdict: nullable(oneOf("pass", "fail", "incomplete")),
    // How many checks ended how.
    summary: nullable(
      record({ verified: amount, warning: amount, unverifiable: amount, failed: amount }),
    ),
    report_digest: nullable(hash),
    requested_by: person,
    requested_at: time,
    finished_at: nullable(time),
  }),
);
export const requestVerification = {
  id: "requestVerification",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/verifications",
  tag: evidence,
  summary: "Have the integrity of evidence checked",
  description:
    "Checks hashes, signatures and order, and changes nothing. Asking again checks again." +
    recorded,
  access: "user",
  action: "evidence.verification.request",
  status: 201,
  params: inCase,
  body: named("RequestVerification", body({ evidence_ids: nullable(some) }, ["evidence_ids"])),
  response: verification,
  errors: reading,
} as const satisfies Operation;
export const listVerifications = {
  id: "listVerifications",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/verifications",
  tag: evidence,
  summary: "List the integrity checks of a case",
  description: "Checks that found no evidence store are listed as failed.",
  access: "user",
  action: "evidence.read_metadata",
  status: 200,
  params: inCase,
  paged: true,
  response: page("VerificationPage", verification),
} as const satisfies Operation;
export const getVerification = {
  id: "getVerification",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/verifications/{verification_id}",
  tag: evidence,
  summary: "Read one integrity check",
  access: "user",
  action: "evidence.read_metadata",
  status: 200,
  params: { ...inCase, verification_id: id("vrf") },
  response: verification,
} as const satisfies Operation;

export const exportStatus = oneOf(
  "pending_approval",
  "approved",
  "rejected",
  "cancelled",
  "expired",
  "superseded",
);
export const exportRequest = named(
  "ExportRequest",
  record({
    id: id("exp"),
    // expired: nobody decided in time, or the approval was not used in time. superseded: the scope
    // of the case has changed since, so the request or its approval no longer counts.
    status: exportStatus,
    scope_revision: revision,
    // Null: everything in the scope of the case.
    evidence_ids: nullable(list(evidenceId)),
    redaction_profile: oneOf("standard"),
    reason,
    requested_by: person,
    requested_at: time,
    expires_at: time,
    // Who approved, rejected or cancelled it.
    decided_by: nullable(person),
    decided_at: nullable(time),
    decision_reason: nullable(reason),
    // Whether somebody else has a role that could approve it now. In a personal workspace nobody has,
    // so a request there cannot be approved. Null once it is decided or has lapsed.
    approver_available: nullable(flag),
    // unavailable: the evidence store cannot produce the bundle of an approved request yet.
    bundle_status: oneOf("unavailable"),
  }),
);
export const requestExport = {
  id: "requestExport",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/exports",
  tag: exports_,
  summary: "Ask for a redacted copy of evidence",
  description:
    "Somebody else has to approve it within 7 days. An approval is bound to this request and to the scope the case has now, and counts for 24 hours. The bundle itself cannot be produced yet, which bundle_status says. An organization that began as a personal workspace cannot export anything yet: resource.conflict with the reason historical_evidence. The evidence store cannot leave out what was recorded in the personal time and arrived later.",
  access: "user",
  action: "evidence.export.request",
  fresh: true,
  status: 201,
  params: inCase,
  body: named(
    "RequestExport",
    body({ evidence_ids: nullable(some), redaction_profile: oneOf("standard"), reason }, [
      "evidence_ids",
      "redaction_profile",
    ]),
  ),
  response: exportRequest,
  idempotent: true,
  errors: ["resource.conflict", "quota.exceeded"],
} as const satisfies Operation;
export const listExports = {
  id: "listExports",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/exports",
  tag: exports_,
  summary: "List the export requests of a case",
  access: "user",
  action: "evidence.export.read",
  status: 200,
  params: inCase,
  query: { status: exportStatus },
  paged: true,
  response: page("ExportRequestPage", exportRequest),
} as const satisfies Operation;
const oneExport = { ...inCase, export_id: id("exp") } as const;
export const getExport = {
  id: "getExport",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/exports/{export_id}",
  tag: exports_,
  summary: "Read one export request",
  access: "user",
  action: "evidence.export.read",
  status: 200,
  params: oneExport,
  response: exportRequest,
} as const satisfies Operation;
export const approveExport = {
  id: "approveExport",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/exports/{export_id}/approve",
  tag: exports_,
  summary: "Approve an export request of somebody else",
  description:
    "It needs a second factor from the last minutes. The person who asked must still have the role that let them ask.",
  access: "user",
  action: "evidence.export.approve",
  fresh: true,
  status: 200,
  exclusive: true,
  params: oneExport,
  response: exportRequest,
  idempotent: true,
  errors: ["resource.conflict", "policy.separation_of_duties"],
} as const satisfies Operation;
export const rejectExport = {
  id: "rejectExport",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/exports/{export_id}/reject",
  tag: exports_,
  summary: "Reject an export request of somebody else",
  access: "user",
  action: "evidence.export.approve",
  fresh: true,
  status: 200,
  params: oneExport,
  body: named("RejectExport", body({ reason })),
  response: exportRequest,
  idempotent: true,
  errors: ["resource.conflict", "policy.separation_of_duties"],
} as const satisfies Operation;
export const cancelExport = {
  id: "cancelExport",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/cases/{case_id}/exports/{export_id}/cancel",
  tag: exports_,
  summary: "Take back your own export request",
  description: "Also after it was approved.",
  access: "user",
  action: "evidence.export.request",
  status: 200,
  params: oneExport,
  response: exportRequest,
  idempotent: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;

// Cases that reach back into the time when the organization was somebody's personal workspace. They
// are closed to everybody. One opens when that person, or an owner once that person is gone, asks
// for it and a security administrator who is neither of the two people named agrees.
const historical = "Historical cases";
export const caseHandover = named(
  "CaseHandover",
  record({
    id: id("hov"),
    // expired: nobody decided in time. replaced: somebody asked for the same case again.
    status: oneOf("pending", "approved", "rejected", "replaced", "expired"),
    // An owner asked, because the person whose workspace it was is gone.
    recovery: flag,
    // Who leads the case once this is approved.
    lead: person,
    reason,
    requested_by: person,
    requested_at: time,
    expires_at: time,
    decided_by: nullable(person),
    decided_at: nullable(time),
    decision_reason: nullable(reason),
    // Whether there is a security administrator who may decide it now. Null once it is decided or
    // has lapsed.
    approver_available: nullable(flag),
  }),
);
export const historicalCase = named(
  "HistoricalCase",
  record({
    id: id("case"),
    created_at: time,
    // Shown to the person whose workspace it was, and while a request is open to the person who made
    // it and to security administrators. Null means: not for you now.
    title: nullable(text(200)),
    scope: nullable(caseScope),
    // The newest one.
    handover: nullable(caseHandover),
  }),
);
export const listHistoricalCases = {
  id: "listHistoricalCases",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/historical-cases",
  tag: historical,
  summary: "List the cases that wait for a handover",
  description:
    "Cases that reach back into the time when the organization was somebody's personal workspace, and are closed to everybody. For that person, owners and security administrators.",
  access: "user",
  action: "case.handover.read",
  historical: true,
  status: 200,
  params: org,
  paged: true,
  response: page("HistoricalCasePage", historicalCase),
} as const satisfies Operation;
const waiting = { ...org, case_id: id("case") } as const;
const askForHandover = named("RequestCaseHandover", body({ lead_id: id("usr"), reason }));
export const requestCaseHandover = {
  id: "requestCaseHandover",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers",
  tag: historical,
  summary: "Ask to open a case from your personal workspace to the organization",
  description:
    "Only the person whose workspace it was can ask. Name who is to lead the case, which can be you. A security administrator who is neither you nor the lead has to approve it within 7 days. The case then opens with exactly the scope it has now, and is an ordinary case from then on. A new request takes the place of an open one.",
  access: "user",
  action: "case.handover.request",
  historical: true,
  fresh: true,
  status: 201,
  params: waiting,
  body: askForHandover,
  response: caseHandover,
  idempotent: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
export const requestCaseRecovery = {
  id: "requestCaseRecovery",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/historical-cases/{case_id}/recovery",
  tag: historical,
  summary: "Ask to open a case whose person is gone",
  description:
    "For an owner, once the person whose workspace it was no longer belongs to the organization or their account is disabled. Everything else is as for a handover: it opens nothing by itself, and somebody else has to approve it.",
  access: "user",
  action: "case.handover.recover",
  historical: true,
  fresh: true,
  status: 201,
  params: waiting,
  body: askForHandover,
  response: caseHandover,
  idempotent: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
const oneHandover = { ...waiting, handover_id: id("hov") } as const;
export const approveCaseHandover = {
  id: "approveCaseHandover",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers/{handover_id}/approve",
  tag: historical,
  summary: "Approve the handover of a case",
  description:
    "For a security administrator who neither asked for it nor would lead the case. It needs a second factor from the last minutes. The person who asked must still be entitled to ask, and the lead must still belong to the organization.",
  access: "user",
  action: "case.handover.decide",
  historical: true,
  fresh: true,
  status: 200,
  exclusive: true,
  params: oneHandover,
  response: caseHandover,
  idempotent: true,
  errors: ["resource.conflict", "policy.separation_of_duties", "policy.self_elevation"],
} as const satisfies Operation;
export const rejectCaseHandover = {
  id: "rejectCaseHandover",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers/{handover_id}/reject",
  tag: historical,
  summary: "Reject the handover of a case",
  description: "The case stays closed. It can be asked for again.",
  access: "user",
  action: "case.handover.decide",
  historical: true,
  fresh: true,
  status: 200,
  params: oneHandover,
  body: named("RejectCaseHandover", body({ reason })),
  response: caseHandover,
  idempotent: true,
  errors: ["resource.conflict", "policy.separation_of_duties", "policy.self_elevation"],
} as const satisfies Operation;
export const evidenceOperations = [
  createCase,
  listCases,
  getCase,
  updateCase,
  closeCase,
  reopenCase,
  changeCaseScope,
  listCaseScopeRevisions,
  listCaseMembers,
  setCaseMember,
  removeCaseMember,
  listEvidence,
  getEvidence,
  getRawEvidence,
  listTimeline,
  listCustody,
  requestVerification,
  listVerifications,
  getVerification,
  requestExport,
  listExports,
  getExport,
  approveExport,
  rejectExport,
  cancelExport,
  listHistoricalCases,
  requestCaseHandover,
  requestCaseRecovery,
  approveCaseHandover,
  rejectCaseHandover,
] as const satisfies readonly Operation[];
