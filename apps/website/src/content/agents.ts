import type { AgentState } from "@/components/agent/AgentCore";

/**
 * Specialized agent roles from the engineering constitution (CLAUDE.md section 5). Each role is
 * a separate identity with its own permissions, not a prompt persona. All roles are planned.
 */
export interface AgentRole {
  id: string;
  name: string;
  short: string;
  responsibilities: string;
  boundary: string;
  state: AgentState;
}

export const coordinator = {
  name: "Coordinator",
  responsibilities:
    "Breaks work into steps, delegates to specialized agents and tracks dependencies.",
  boundary: "Cannot raise any other agent's privileges.",
};

export const agentRoles: AgentRole[] = [
  {
    id: "analyst",
    name: "Product analyst",
    short: "Analyst",
    responsibilities: "Discovery, the requirements specification, backlog and traceability.",
    boundary: "Drafts only. A person approves the brief and the requirements.",
    state: "planning",
  },
  {
    id: "architect",
    name: "Architect",
    short: "Architect",
    responsibilities: "System, data and API design, decision records and trade-offs.",
    boundary: "Drafts only. Architecture needs approval before any code is written.",
    state: "thinking",
  },
  {
    id: "designer",
    name: "UI/UX designer",
    short: "Designer",
    responsibilities: "User flows, design tokens, wireframes and safe interactive previews.",
    boundary: "Drafts only. Previews render in a sandboxed origin without credentials.",
    state: "planning",
  },
  {
    id: "engineer",
    name: "Software engineer",
    short: "Engineer",
    responsibilities: "Frontend, backend and native changes, tests and refactors.",
    boundary: "Works in a scoped workspace and task branch. Pushes need approval.",
    state: "coding",
  },
  {
    id: "qa",
    name: "QA",
    short: "QA",
    responsibilities: "Writes and runs tests, reproduces issues and checks acceptance criteria.",
    boundary: "Test workspace only. No production writes.",
    state: "testing",
  },
  {
    id: "reviewer",
    name: "Code reviewer",
    short: "Reviewer",
    responsibilities: "Reviews correctness, maintainability and performance.",
    boundary: "Read-only by default. Cannot approve its own team's work.",
    state: "reviewing",
  },
  {
    id: "security",
    name: "Security",
    short: "Security",
    responsibilities: "Authorized scanning, threat modelling and supply-chain checks.",
    boundary: "Explicitly authorized scope only. Never scans arbitrary external targets.",
    state: "reading",
  },
  {
    id: "devops",
    name: "DevOps and SRE",
    short: "DevOps",
    responsibilities: "Infrastructure plans, builds, deployments and rollbacks.",
    boundary: "Short-lived grants. Every environment change needs its own approval.",
    state: "awaiting",
  },
  {
    id: "forensic",
    name: "Forensic investigator",
    short: "Forensics",
    responsibilities: "Evidence queries, timeline reconstruction and case reports.",
    boundary: "Read-only case scope. Evidence exports need approval. Never edits evidence.",
    state: "reviewing",
  },
];
