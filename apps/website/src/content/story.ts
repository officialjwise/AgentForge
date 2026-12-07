/**
 * One synthetic story shared by the website's concept demos and the product film
 * (apps/explainer), so every surface shows the same project, people, release and incident.
 *
 * Nothing here is real. The organization (Acme), the people, the project, every ID, hash,
 * address, date and number are invented to illustrate planned capabilities. The address
 * 203.0.113.77 is from the TEST-NET-3 range reserved for documentation. Keep it obviously
 * fictional, and never present any of it as a customer, a team or a measured result.
 */

/* People and agents ---------------------------------------------------------------------------- */

export type PersonId = "dana" | "kofi" | "ama" | "lena" | "marco" | "priya" | "sam";

export interface Person {
  id: PersonId;
  name: string;
  first: string;
  role: string;
  initials: string;
  /** Avatar tint, a token colour so avatars follow the theme. */
  tint: string;
}

export const people: Record<PersonId, Person> = {
  dana: {
    id: "dana",
    name: "Dana Okafor",
    first: "Dana",
    role: "Product owner",
    initials: "DO",
    tint: "var(--af-color-accent)",
  },
  kofi: {
    id: "kofi",
    name: "Kofi Mensah",
    first: "Kofi",
    role: "Engineering manager",
    initials: "KM",
    tint: "var(--af-color-info)",
  },
  ama: {
    id: "ama",
    name: "Ama Serwaa",
    first: "Ama",
    role: "Product designer",
    initials: "AS",
    tint: "var(--af-color-ember)",
  },
  lena: {
    id: "lena",
    name: "Lena Fischer",
    first: "Lena",
    role: "Software architect",
    initials: "LF",
    tint: "var(--af-color-success)",
  },
  marco: {
    id: "marco",
    name: "Marco Ruiz",
    first: "Marco",
    role: "Software engineer",
    initials: "MR",
    tint: "var(--af-color-warning)",
  },
  priya: {
    id: "priya",
    name: "Priya Nair",
    first: "Priya",
    role: "Security analyst",
    initials: "PN",
    tint: "var(--af-color-danger)",
  },
  sam: {
    id: "sam",
    name: "Sam Whitaker",
    first: "Sam",
    role: "Forensic investigator",
    initials: "SW",
    tint: "var(--af-color-source-sensor)",
  },
};

export type AgentId =
  | "analyst"
  | "architect"
  | "designer"
  | "engineer"
  | "qa"
  | "reviewer"
  | "security"
  | "devops"
  | "forensic"
  | "coordinator";

/** Display names of the agent roles used in the story (the full roles are in agents.ts). */
export const agentNames: Record<AgentId, string> = {
  analyst: "Product analyst agent",
  architect: "Architect agent",
  designer: "UI/UX agent",
  engineer: "Engineer agent",
  qa: "QA agent",
  reviewer: "Reviewer agent",
  security: "Security agent",
  devops: "DevOps agent",
  forensic: "Forensic assistant",
  coordinator: "Coordinator agent",
};

export type Assignee = { kind: "person"; id: PersonId } | { kind: "agent"; id: AgentId };

export function assigneeName(a: Assignee): string {
  return a.kind === "person" ? people[a.id].name : agentNames[a.id];
}

/* Project workspace ---------------------------------------------------------------------------- */

export const project = {
  org: "Acme",
  key: "STK",
  name: "Stockroom",
  idea: "Build an inventory management system for our three warehouses.",
  repo: "acme/inventory-service",
  service: "inventory-service",
  sprint: { name: "Sprint 4", range: "Nov 10 to Nov 21", done: 9, total: 16 },
} as const;

export type MilestoneState = "done" | "active" | "upcoming";

export interface Milestone {
  id: string;
  name: string;
  due: string;
  state: MilestoneState;
  /** Position on the timeline, 0..1 across the visible range (Nov 3 to Nov 21). */
  at: number;
}

export const milestones: Milestone[] = [
  { id: "M1", name: "Requirements approved", due: "Nov 4", state: "done", at: 0.06 },
  { id: "M2", name: "Design approved", due: "Nov 7", state: "done", at: 0.22 },
  { id: "M3", name: "Reservations ready", due: "Nov 14", state: "active", at: 0.6 },
  { id: "M4", name: "Staging release", due: "Nov 17", state: "upcoming", at: 0.78 },
  { id: "M5", name: "Production rollout", due: "Nov 18", state: "upcoming", at: 0.86 },
];

export type TaskStatus = "backlog" | "todo" | "in_progress" | "in_review" | "blocked" | "done";

export const taskStatusLabel: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "To do",
  in_progress: "In progress",
  in_review: "In review",
  blocked: "Blocked",
  done: "Done",
};

export interface Epic {
  id: string;
  name: string;
}

export const epics: Epic[] = [
  { id: "E1", name: "Stock tracking" },
  { id: "E2", name: "Reservations" },
  { id: "E3", name: "Alerts and reporting" },
];

export interface Task {
  id: string;
  title: string;
  epic: string;
  kind: "story" | "task" | "subtask";
  status: TaskStatus;
  assignee?: Assignee;
  /** A person who reviews or approves the work. */
  reviewer?: PersonId;
  milestone: string;
  dependsOn?: string[];
  /** One line of linked engineering state: a pull request, test result or approval. */
  link?: string;
  /** Why the task is blocked. */
  blocker?: string;
  /** Timeline bar, 0..1 across the visible range (Nov 3 to Nov 21). */
  span: [number, number];
}

export const tasks: Task[] = [
  {
    id: "STK-21",
    title: "Requirements: reservations with a TTL",
    epic: "E2",
    kind: "story",
    status: "done",
    assignee: { kind: "agent", id: "analyst" },
    reviewer: "dana",
    milestone: "M1",
    link: "SRS-INV-001 rev 3 approved",
    span: [0.0, 0.08],
  },
  {
    id: "STK-24",
    title: "Architecture: reservation service and data model",
    epic: "E2",
    kind: "story",
    status: "done",
    assignee: { kind: "agent", id: "architect" },
    reviewer: "lena",
    milestone: "M2",
    dependsOn: ["STK-21"],
    link: "ADR-0004 approved",
    span: [0.08, 0.2],
  },
  {
    id: "STK-27",
    title: "Wireframes: reservation flow",
    epic: "E2",
    kind: "story",
    status: "done",
    assignee: { kind: "agent", id: "designer" },
    reviewer: "ama",
    milestone: "M2",
    dependsOn: ["STK-21"],
    link: "Wireframes v3 approved",
    span: [0.1, 0.22],
  },
  {
    id: "STK-31",
    title: "Reserve stock with a row lock and a TTL",
    epic: "E2",
    kind: "task",
    status: "in_review",
    assignee: { kind: "agent", id: "engineer" },
    reviewer: "marco",
    milestone: "M3",
    dependsOn: ["STK-24"],
    link: "PR #214 · 6 of 6 tests passed",
    span: [0.26, 0.5],
  },
  {
    id: "STK-32",
    title: "Expire reservations after the TTL",
    epic: "E2",
    kind: "task",
    status: "in_progress",
    assignee: { kind: "agent", id: "engineer" },
    reviewer: "marco",
    milestone: "M3",
    dependsOn: ["STK-31"],
    span: [0.42, 0.58],
  },
  {
    id: "STK-33",
    title: "Prevent oversell under concurrent checkout",
    epic: "E2",
    kind: "task",
    status: "in_progress",
    assignee: { kind: "person", id: "marco" },
    milestone: "M3",
    dependsOn: ["STK-31"],
    span: [0.44, 0.6],
  },
  {
    id: "STK-34",
    title: "Migration: reservations table",
    epic: "E2",
    kind: "task",
    status: "blocked",
    assignee: { kind: "agent", id: "devops" },
    reviewer: "kofi",
    milestone: "M4",
    dependsOn: ["STK-24"],
    blocker: "Waiting for approval to run the migration in staging",
    span: [0.5, 0.7],
  },
  {
    id: "STK-35",
    title: "Threat model: stock API",
    epic: "E1",
    kind: "task",
    status: "todo",
    assignee: { kind: "agent", id: "security" },
    reviewer: "priya",
    milestone: "M4",
    span: [0.56, 0.72],
  },
  {
    id: "STK-37",
    title: "Load test: reservations at 200 requests per second",
    epic: "E2",
    kind: "task",
    status: "todo",
    assignee: { kind: "agent", id: "qa" },
    milestone: "M4",
    dependsOn: ["STK-31", "STK-32"],
    span: [0.62, 0.76],
  },
  {
    id: "STK-38",
    title: "Release 1.4.0 to staging",
    epic: "E2",
    kind: "task",
    status: "todo",
    assignee: { kind: "agent", id: "devops" },
    reviewer: "kofi",
    milestone: "M4",
    dependsOn: ["STK-34", "STK-37"],
    span: [0.74, 0.8],
  },
  {
    id: "STK-36",
    title: "Low-stock alerts",
    epic: "E3",
    kind: "story",
    status: "backlog",
    milestone: "M5",
    span: [0.82, 0.98],
  },
];

export const boardColumns: TaskStatus[] = ["todo", "in_progress", "in_review", "blocked", "done"];

export interface ActivityItem {
  id: string;
  actor: Assignee;
  /** What happened, written to follow the actor's name. */
  text: string;
  /** Task or artifact the item refers to. */
  ref?: string;
  time: string;
  kind: "pr" | "review" | "approval" | "assign" | "blocked" | "comment" | "milestone" | "test";
}

/** Newest first. */
export const activity: ActivityItem[] = [
  {
    id: "act-7",
    actor: { kind: "agent", id: "devops" },
    text: "is blocked: the staging migration needs an approval",
    ref: "STK-34",
    time: "2 min ago",
    kind: "blocked",
  },
  {
    id: "act-6",
    actor: { kind: "person", id: "dana" },
    text: "asked @Kofi: can we still reach the staging date?",
    ref: "M4",
    time: "6 min ago",
    kind: "comment",
  },
  {
    id: "act-5",
    actor: { kind: "person", id: "marco" },
    text: "requested a change: make the TTL configurable",
    ref: "PR #214",
    time: "18 min ago",
    kind: "review",
  },
  {
    id: "act-4",
    actor: { kind: "agent", id: "engineer" },
    text: "opened a pull request, 6 of 6 tests passed",
    ref: "STK-31",
    time: "31 min ago",
    kind: "pr",
  },
  {
    id: "act-3",
    actor: { kind: "person", id: "kofi" },
    text: "assigned the migration to the DevOps agent",
    ref: "STK-34",
    time: "1 h ago",
    kind: "assign",
  },
  {
    id: "act-2",
    actor: { kind: "person", id: "ama" },
    text: "approved the reservation wireframes",
    ref: "STK-27",
    time: "Yesterday",
    kind: "approval",
  },
  {
    id: "act-1",
    actor: { kind: "agent", id: "coordinator" },
    text: "marked the milestone reached: Design approved",
    ref: "M2",
    time: "Yesterday",
    kind: "milestone",
  },
];

export const projectSummary = {
  author: agentNames.coordinator,
  basis: "Generated from 14 linked records. Review it before relying on it.",
  headline: "Sprint 4 is on track for the Reservations milestone.",
  points: [
    "9 of 16 tasks are done; 2 are in progress and 1 is in review.",
    "1 blocker: the staging migration (STK-34) is waiting for Kofi Mensah's approval.",
    "Risk: the load test (STK-37) depends on two tasks that are still open.",
  ],
  next: "Suggested next step: review the migration plan and approve or decline it.",
} as const;

/* ForgeMCP: tools and one governed tool call --------------------------------------------------- */

export interface ToolFamily {
  id: string;
  label: string;
  examples: string;
  /** Default decision for the family in this story. */
  access: "allowed" | "approval" | "read-only";
}

export const toolFamilies: ToolFamily[] = [
  {
    id: "git",
    label: "Git and GitHub",
    examples: "branches, commits, pull requests",
    access: "approval",
  },
  { id: "repos", label: "Source repositories", examples: "search, read", access: "read-only" },
  { id: "files", label: "Workspace files", examples: "read, edit, diff", access: "allowed" },
  { id: "db", label: "Databases", examples: "read-only queries", access: "read-only" },
  { id: "dev", label: "Development tools", examples: "lint, format, debug", access: "allowed" },
  { id: "build", label: "Build and test", examples: "build, test, report", access: "allowed" },
  { id: "browser", label: "Browser", examples: "open, inspect, screenshot", access: "allowed" },
  { id: "cloud", label: "Cloud infrastructure", examples: "describe, plan", access: "read-only" },
  { id: "project", label: "Project workspace", examples: "tasks, milestones", access: "allowed" },
  {
    id: "security",
    label: "Security and forensics",
    examples: "scans, evidence queries",
    access: "read-only",
  },
  { id: "external", label: "External integrations", examples: "chat, docs", access: "approval" },
];

/** The governed tool call shown step by step: request, checks, approval, execution, record. */
export const toolCall = {
  agent: agentNames.engineer,
  identity: "agent:engineer · run-0192",
  tool: "github.create_pull_request",
  target: "acme/inventory-service · main ← feat/reservations @ 3f9c2e1",
  checks: [
    { label: "Identity", detail: "agent:engineer, enrolled", ok: true },
    { label: "Scope", detail: "repository acme/inventory-service", ok: true },
    { label: "Arguments", detail: "match the tool schema v1.4", ok: true },
    { label: "Policy", detail: "POL-GIT-003 requires one human approval", ok: true },
  ],
  approval: { id: "apr_0912", by: "marco" as PersonId, note: "single use · expires in 15 min" },
  result: "Pull request #214 opened",
  record: "ev_7a05 · tool call, decision, approval and result linked",
  denied: {
    tool: "deploy.promote production",
    reason: "Agents cannot deploy to production. Ask a release approver.",
  },
} as const;

/* ForgeDeploy: a governed release -------------------------------------------------------------- */

export const release = {
  version: "1.4.0",
  previous: "1.3.2",
  commit: "3f9c2e1",
  artifact: "sha256:9b1d…e47a",
  approver: "kofi" as PersonId,
  approval: "apr_0917",
} as const;

export interface PipelineStage {
  id: string;
  label: string;
  detail: string;
  /** Module that does the work in the planned design. */
  by: string;
  gate?: "human";
}

export const pipeline: PipelineStage[] = [
  { id: "review", label: "Code review", detail: "PR #214 approved by Marco Ruiz", by: "ForgeMCP" },
  { id: "test", label: "Tests", detail: "148 passed in an isolated workspace", by: "ForgeRuntime" },
  { id: "scan", label: "Security scan", detail: "0 high, 1 low finding", by: "ForgeShield" },
  { id: "build", label: "Build", detail: "inventory-service 1.4.0, built once", by: "ForgeDeploy" },
  {
    id: "verify",
    label: "Artifact verified",
    detail: "signed digest sha256:9b1d…e47a, SBOM attached",
    by: "ForgeDeploy",
  },
  { id: "staging", label: "Staging", detail: "smoke tests 12 of 12", by: "ForgeDeploy" },
  {
    id: "approve",
    label: "Release approval",
    detail: "Kofi Mensah approves this digest for production",
    by: "ForgeIdentity",
    gate: "human",
  },
  { id: "rollout", label: "Production rollout", detail: "10%, 50%, 100%", by: "ForgeDeploy" },
  { id: "observe", label: "Monitoring", detail: "health checks and alerts", by: "ForgeObserve" },
];

export const environments = [
  { id: "development", label: "Development", version: "1.4.0", health: "healthy" },
  { id: "staging", label: "Staging", version: "1.4.0", health: "healthy" },
  { id: "production", label: "Production", version: "1.3.2", health: "healthy" },
] as const;

export const releaseHistory = [
  { version: "1.4.0", when: "Nov 18, 14:02", by: "Kofi Mensah", state: "rolling out" },
  { version: "1.3.2", when: "Nov 11, 10:20", by: "Kofi Mensah", state: "rollback target" },
  { version: "1.3.1", when: "Nov 6, 16:45", by: "Dana Okafor", state: "superseded" },
] as const;

export const rolloutHealth = {
  errorRate: "0.2%",
  latencyP95: "84 ms",
  instances: "6 of 6 healthy",
} as const;

/* The incident: unexpected activity after the release ------------------------------------------ */

export const incident = {
  finding: {
    id: "FINDING-0042",
    title: "Unexpected outbound connection attempt",
    where: "inventory-service 1.4.0 · production",
    severity: "High",
    raisedBy: "ForgeShield",
    reviewer: "priya" as PersonId,
  },
  case: {
    id: "CASE-0207",
    title: "Unexpected outbound connection after release 1.4.0",
    window: "Nov 17, 16:41 to Nov 18, 14:16 UTC",
    investigator: "sam" as PersonId,
  },
  address: "203.0.113.77:443",
  dependency: "example-parser 1.4.2",
  containment: "Roll back production to 1.3.2",
  remediation: "PR #221 · pin example-parser to 1.4.1",
} as const;

export type EvidenceLink = "observed" | "corroborated" | "inferred" | "unknown";

export const evidenceLinkLabel: Record<EvidenceLink, string> = {
  observed: "Observed",
  corroborated: "Corroborated",
  inferred: "Inferred",
  unknown: "Unknown",
};

export type EvidenceSource = "agent" | "git" | "build" | "deploy" | "sensor";

export const evidenceSources: Record<EvidenceSource, { label: string; acquired: string }> = {
  agent: { label: "Agent runtime", acquired: "tool calls and approvals" },
  git: { label: "Git provider", acquired: "commits and pull requests" },
  build: { label: "Build system", acquired: "artifact attestations" },
  deploy: { label: "ForgeDeploy", acquired: "release and approval records" },
  sensor: { label: "ForgeSensor", acquired: "runtime observations" },
};

export interface CaseEvent {
  id: string;
  time: string;
  source: EvidenceSource;
  /** What the record says happened. */
  event: string;
  actor: string;
  link: EvidenceLink;
  /** Short content hash shown beside the record. */
  hash: string;
}

/** The case timeline in order. The gap and the inferred link are part of the story. */
export const caseEvents: CaseEvent[] = [
  {
    id: "ev_7a01",
    time: "Nov 17 16:41:08",
    source: "agent",
    event: "Tool call: add dependency example-parser 1.4.2",
    actor: "Engineer agent, approved by Marco Ruiz",
    link: "observed",
    hash: "4c1f…9d02",
  },
  {
    id: "ev_7a05",
    time: "Nov 17 17:05:44",
    source: "git",
    event: "Pull request #214 merged at commit 3f9c2e1",
    actor: "Marco Ruiz",
    link: "corroborated",
    hash: "a83e…51bc",
  },
  {
    id: "ev_7a09",
    time: "Nov 18 13:40:12",
    source: "build",
    event: "Artifact sha256:9b1d…e47a built and signed",
    actor: "Build 881",
    link: "corroborated",
    hash: "0e72…c4a9",
  },
  {
    id: "ev_7a12",
    time: "Nov 18 14:02:30",
    source: "deploy",
    event: "Release 1.4.0 promoted to production",
    actor: "DevOps agent, approved by Kofi Mensah",
    link: "corroborated",
    hash: "77b0…2e61",
  },
  {
    id: "ev_7a16",
    time: "Nov 18 14:09:31",
    source: "sensor",
    event: "Process started: node → sh → curl",
    actor: "inventory-service, process 4182",
    link: "observed",
    hash: "d95a…07f3",
  },
  {
    id: "ev_7a17",
    time: "Nov 18 14:09:33",
    source: "sensor",
    event: "Connection attempt to 203.0.113.77:443, blocked",
    actor: "process 4183 (curl)",
    link: "observed",
    hash: "31c8…be40",
  },
  {
    id: "gap_01",
    time: "Nov 18 14:09:40",
    source: "sensor",
    event: "No sensor heartbeat for 14 seconds",
    actor: "Collection gap",
    link: "unknown",
    hash: "",
  },
];

export const caseInference = {
  statement: "The connection attempt came from the new dependency, example-parser 1.4.2.",
  link: "inferred" as EvidenceLink,
  basis: "Process lineage and timing. Not yet confirmed by comparing the package contents.",
  supports: ["ev_7a01", "ev_7a16", "ev_7a17"],
};

export const assistant = {
  name: agentNames.forensic,
  summary:
    "Six records connect the dependency change to the blocked connection. Five are observed or corroborated; one link is inferred.",
  questions: [
    "Did the same connection attempt happen in staging?",
    "What changed between example-parser 1.4.1 and 1.4.2?",
    "Is anything missing from the 14-second collection gap?",
  ],
  caution: "Suggestions only. The investigator reviews every finding.",
} as const;

export const custody = [
  { step: "Acquired", detail: "ForgeSensor, collector prod-03", time: "14:09:33" },
  { step: "Sealed", detail: "signed batch, 6 records", time: "14:09:41" },
  { step: "Verified", detail: "chain intact, signatures valid", time: "14:16:02" },
  { step: "Accessed", detail: "Sam Whitaker, case scope", time: "14:18:20" },
] as const;

export const caseReport = {
  id: "REPORT-0207 v1",
  counts: { observed: 3, corroborated: 3, inferred: 1, unknown: 1 },
  note: "Attribution to the dependency is inferred, pending a package comparison.",
  status: "Ready for independent review",
} as const;

/* Lifecycle ------------------------------------------------------------------------------------ */

/** The twelve connected activities, in order. */
export const lifecycleStages = [
  "Idea",
  "Requirements",
  "Planning",
  "Architecture",
  "Design",
  "Implementation",
  "Testing",
  "Security review",
  "Approval",
  "Deployment",
  "Monitoring",
  "Investigation",
] as const;
