import type { Metadata } from "next";
import { AgentOrbit } from "@/components/demos/AgentOrbit";
import { ApprovalDemo } from "@/components/demos/ApprovalDemo";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";
import { ScrollRegion } from "@/components/ui/ScrollRegion";

export const metadata: Metadata = pageMetadata({
  title: "Agents",
  description:
    "Specialized AgentForge agents with separate permissions, an owned execution harness and deterministic policy decisions. Planned capability.",
  path: "/product/agents",
});

const ROLES = [
  ["Product analyst", "Discovery, SRS, backlog and requirements traceability", "Draft only"],
  ["Architect", "System, data and API design, ADRs and tradeoffs", "Draft only"],
  ["UI and UX designer", "User flows, design tokens, wireframes and safe previews", "Draft only"],
  [
    "Software engineer",
    "Frontend, backend and native changes, tests and refactors",
    "Scoped workspace and branch",
  ],
  [
    "QA",
    "Tests, reproductions and acceptance verification",
    "Test workspace; no production writes",
  ],
  ["Code reviewer", "Correctness, maintainability and performance review", "Read-only by default"],
  [
    "Security",
    "Authorized scanning, threat modelling and supply-chain review",
    "Explicitly authorized scope only",
  ],
  [
    "DevOps and SRE",
    "Infrastructure plans, builds, deployments and rollback",
    "Short-lived environment grants",
  ],
  ["Forensic investigator", "Evidence queries, timelines and reports", "Read-only case scope"],
  [
    "Coordinator",
    "Decomposes tasks, delegates and manages dependencies",
    "Cannot raise other agents' privileges",
  ],
] as const;

const STEPS = [
  "Inspect the repository and its instructions",
  "Establish the task, plan and permissions",
  "The model requests a tool call",
  "Validate the schema and scope",
  "Deterministic policy and approval decision",
  "Execute in the selected workspace",
  "Return bounded, real output and artifact references",
  "Update state and evidence, then repeat until verified, cancelled, out of budget or blocked",
];

export default function AgentsPage() {
  return (
    <>
      <PageHero
        eyebrow="Agents"
        status="planned"
        title="Specialized agents with real boundaries."
        lead="Each agent role has its own permissions, not just its own prompt. Models propose actions; our deterministic harness, policy engine and runtime decide what runs and record what happened."
      />

      <section aria-label="Agent roles concept preview" className="pb-20 sm:pb-28">
        <Container size="wide">
          <AgentOrbit />
        </Container>
      </section>

      <section aria-label="Approval demo" className="pb-20 sm:pb-28">
        <Container size="wide">
          <ApprovalDemo />
        </Container>
      </section>

      <SplitSection
        id="roles-title"
        eyebrow="Roles"
        title="Ten roles, each with an authority boundary."
        lead="Development starts with a single coding agent and a deterministic orchestrator. More roles are added only after real workflow and contract tests pass."
      >
        <ScrollRegion label="Agent roles" className="rounded-xl border border-line">
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="sr-only">
              Planned agent roles, responsibilities and authority boundaries
            </caption>
            <thead className="bg-surface-1 text-fg">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Role
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Responsibilities
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Authority
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {ROLES.map(([role, resp, auth]) => (
                <tr key={role}>
                  <th scope="row" className="px-4 py-3 font-medium whitespace-nowrap text-fg">
                    {role}
                  </th>
                  <td className="px-4 py-3 text-muted">{resp}</td>
                  <td className="px-4 py-3 font-mono text-[12px] text-fg/85">{auth}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
        <p className="mt-4 text-sm text-muted">
          High-risk changes need review by a different human or role. Independent agent review
          supplements required human approval; it never replaces it.
        </p>
      </SplitSection>

      <SplitSection
        id="loop-title"
        eyebrow="Execution contract"
        title="Real execution, not simulated output."
        lead="Shell commands are real processes in the chosen sandbox. Tests report real exit codes. Nothing is retried blindly if the outcome of a side effect is uncertain."
      >
        <ol className="space-y-2">
          {STEPS.map((step, i) => (
            <li
              key={step}
              className="flex items-start gap-4 rounded-xl border border-line bg-surface-1/50 px-4 py-3.5"
            >
              <span className="grid size-6 shrink-0 place-items-center rounded-md bg-accent-soft font-mono text-[11px] text-accent">
                {i + 1}
              </span>
              <span className="text-[15px] text-fg/90">{step}</span>
            </li>
          ))}
        </ol>
      </SplitSection>

      <SplitSection
        id="modes-title"
        eyebrow="Modes and tools"
        title="Modes set intent. Scopes are enforced separately."
        lead="A UI mode never grants permissions on its own, and no model instruction can grant itself new privileges."
      >
        <DefinitionList
          items={[
            {
              term: "Modes",
              detail:
                "Ask, Plan, Edit, Agent, Autonomous, Security and Forensics, each enforced against the actual scopes granted to the run.",
            },
            {
              term: "Workspace tools",
              detail:
                "File read, search, create, edit and delete with path, symlink and traversal protection, atomic edits and diff review.",
            },
            {
              term: "Execution tools",
              detail:
                "Process start, output and stop; test discovery and execution; persistent terminal sessions separated from non-interactive jobs.",
            },
            {
              term: "Browser tools",
              detail:
                "Isolated per-run browser contexts for navigation, screenshots, accessibility checks and end-to-end tests against authorized previews.",
            },
            {
              term: "Budgets",
              detail:
                "Step, token, time, cost, concurrency and output limits, with pause, resume and cancel at any point.",
            },
            {
              term: "Models",
              detail:
                "Anthropic is the primary provider and Google the second. Fallback between providers is visible, policy-approved and audited.",
            },
          ]}
        />
        <Callout className="mt-6" title="What agents will not do">
          Approve their own work, bypass branch protection, deploy to production without an
          environment approval, or run destructive containment on their own. Agent output is not
          marketed as guaranteed correct.
        </Callout>
      </SplitSection>

      <CtaBand />
    </>
  );
}
