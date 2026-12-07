import type { Availability } from "./types";

/**
 * Public view of the delivery phases. Mirrors docs/planning/roadmap.md in the repository.
 * Only Phase 0A has produced a working artifact (this website, as a local preview). Everything
 * else is planned and must not be presented as available until a phase gate actually passes.
 */
export interface PhaseSummary {
  id: string;
  name: string;
  summary: string;
  status: Availability;
  /** Optional custom status text, for example "In owner review". */
  statusLabel?: string;
}

export const phases: PhaseSummary[] = [
  {
    id: "0A",
    name: "Public website",
    summary: "This site: brand, design tokens, product narrative and honest availability labels.",
    status: "in-development",
    statusLabel: "In owner review",
  },
  {
    id: "0B",
    name: "Engineering foundation",
    summary:
      "Requirements, architecture decisions, threat model, build and test automation, and the event schema.",
    status: "planned",
  },
  {
    id: "1",
    name: "ForgeSensor",
    summary:
      "Independent runtime evidence collection for authorized workloads, with loss and health reporting.",
    status: "planned",
  },
  {
    id: "2",
    name: "ForgeForensics",
    summary: "Signed evidence batches, custody, verification and timeline reconstruction.",
    status: "planned",
  },
  {
    id: "3",
    name: "Identity and control plane",
    summary: "Tenants, OIDC, scoped authorization and the evidence API.",
    status: "planned",
  },
  {
    id: "4",
    name: "ForgeRuntime",
    summary: "Isolated workspaces, real process execution and backend switching.",
    status: "planned",
  },
  {
    id: "5",
    name: "ForgeMCP and Git",
    summary: "Policy and approval service, secure MCP gateway and GitHub App workflow.",
    status: "planned",
  },
  {
    id: "6",
    name: "ForgeCore agent",
    summary: "Model gateway, owned agent harness, tests, browser tools and CLI alpha.",
    status: "planned",
  },
  {
    id: "7",
    name: "Full lifecycle",
    summary: "Specialized agents, versioned artifacts and design previews before code.",
    status: "planned",
  },
  {
    id: "8",
    name: "ForgeShield and investigation",
    summary: "Security findings, incident cases, correlation and signed reports.",
    status: "planned",
  },
  {
    id: "9",
    name: "ForgeDeploy and AWS",
    summary: "Signed artifacts, staging promotion and cloud audit evidence.",
    status: "planned",
  },
  {
    id: "10",
    name: "Observability and automations",
    summary: "Telemetry, schedules, webhooks and issue-to-PR workflows.",
    status: "planned",
  },
  {
    id: "11",
    name: "Forge Web and VS Code extension",
    summary: "Shared design system, organization console and editor extension.",
    status: "planned",
  },
  {
    id: "12",
    name: "Forge IDE",
    summary: "Branded Code - OSS desktop editor with signed builds and updates.",
    status: "planned",
  },
  {
    id: "13",
    name: "Enterprise hardening",
    summary: "Load, isolation, backup, retention and a private pilot.",
    status: "planned",
  },
  {
    id: "14",
    name: "Commercial launch readiness",
    summary: "Accounts, subscriptions, signed downloads, public docs and status.",
    status: "planned",
  },
];
