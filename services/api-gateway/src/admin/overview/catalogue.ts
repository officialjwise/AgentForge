// What the overview shows. Every number says what it counts. A part of the platform that does not exist
// yet is on the list with the phase that builds it, and has neither a state nor a number.
import type { Queue } from "../ports/figures";
export const figures = {
  "organizations.active": {
    title: "Active organizations",
    counts: "Organizations that are not suspended. Personal workspaces are counted apart.",
  },
  "organizations.suspended": {
    title: "Suspended organizations",
    counts: "Organizations that the platform has suspended, personal workspaces included.",
  },
  "workspaces.personal": {
    title: "Personal workspaces",
    counts: "Personal workspaces in use.",
  },
  "users.active": { title: "Customer accounts", counts: "Accounts of customers that can sign in." },
  "users.disabled": {
    title: "Disabled accounts",
    counts: "Accounts of customers that the platform has disabled.",
  },
  "users.new": { title: "New accounts", counts: "Accounts made in the last 30 days." },
  "staff.active": {
    title: "Staff",
    counts: "Members of staff who have signed in and are not suspended.",
  },
  "staff.invited": {
    title: "Invited staff",
    counts: "Members of staff who have never signed in.",
  },
  "staff.suspended": { title: "Suspended staff", counts: "Members of staff who are suspended." },
  "staff.owners": {
    title: "Platform owners",
    counts: "Owners who have signed in and are not suspended.",
  },
  "approvals.waiting": {
    title: "Requests to decide",
    counts: "Requests for a change that wait for somebody's decision.",
  },
  "approvals.held": {
    title: "Requests held back",
    counts:
      "Changes that one person asked for alone and that wait for the end of a cooling-off period.",
  },
  "reviews.waiting": {
    title: "Reviews",
    counts: "Actions that somebody else still has to look at.",
  },
  "support.requested": {
    title: "Access asked for",
    counts: "Requests of support that no customer has answered yet.",
  },
  "support.active": {
    title: "Open support access",
    counts: "Access that a customer agreed to and that is open now.",
  },
  "support.emergency": {
    title: "Open emergency access",
    counts: "Access without the customer's consent that is open now.",
  },
  "data_requests.accepted": {
    title: "Data requests",
    counts: "Approved requests for a customer's data that wait for the service that prepares it.",
  },
  "data_requests.blocked": {
    title: "Blocked data requests",
    counts: "Approved deletions that wait, because nothing can check for a legal hold yet.",
  },
  "findings.open": {
    title: "Findings",
    counts: "What the checks of the audit trail and of accounts found and nobody has closed.",
  },
  "audit.entries": {
    title: "Audit entries",
    counts: "Entries in the audit trail of the platform.",
  },
  "audit.unanchored": {
    title: "Entries without an anchor",
    counts:
      "Entries that came after the last anchor. There is no number as long as nothing was ever anchored.",
  },
  "evidence.waiting": {
    title: "Records for the evidence store",
    counts: "Ceremonies, role grants and emergency accesses that wait for an evidence store.",
  },
  "notices.current": { title: "Notices", counts: "Notices that customers see now." },
} as const satisfies Record<string, { readonly title: string; readonly counts: string }>;
export type Figure = keyof typeof figures;
export const queueTitles: Readonly<Record<Queue, string>> = {
  events: "Events",
  mail: "Email",
  trail_records: "Records for the trails of customers",
  support_reads: "Reads of support for the platform's trail",
  identity_work: "Work at the identity provider",
};
export const services = {
  customer_api: "Customer API",
  administration: "Administration API",
  relay: "Relay",
  database: "Database",
  staff_identity: "Identity provider for staff",
  mail: "Email",
  evidence_store: "Evidence store",
  tool_policy: "Tool policy and registry",
  model_gateway: "Model gateway",
  agent_runs: "Agent runs",
  security_findings: "Security findings and incidents",
  managed_execution: "Managed execution",
  monitoring: "Monitoring and alerts",
  support_tickets: "Support tickets",
  finance: "Plans, subscriptions and finance",
  releases: "Releases and downloads",
} as const;
export type Service = keyof typeof services;
// The phase of the plan that builds it (prompts/PHASE-INDEX.md).
export const phases = {
  evidence_store: "2",
  tool_policy: "5A",
  model_gateway: "6A",
  agent_runs: "6B",
  security_findings: "8A",
  managed_execution: "9C",
  monitoring: "10A",
  support_tickets: "14B",
  finance: "14C",
  releases: "14D",
} as const satisfies Partial<Record<Service, string>>;
