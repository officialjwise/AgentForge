import type { Metadata } from "next";
import Link from "next/link";
import { ToolCallDemo } from "@/components/demos/ToolCallDemo";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Tools and integrations",
  description:
    "ForgeMCP is the planned gateway between AgentForge agents and your tools: repositories, build and test, browsers, databases, cloud and team services, with every call checked against identity, scope and policy. Planned capability.",
  path: "/product/integrations",
});

export default function IntegrationsPage() {
  return (
    <>
      <PageHero
        eyebrow="ForgeMCP: tools and integrations"
        status="planned"
        title="Agents use your tools. You decide which, and how."
        lead="ForgeMCP is the planned gateway between agents and everything they can touch. It uses the open Model Context Protocol, so tools are described in a standard way, and it checks every request before anything runs."
      />

      <section aria-label="Governed tool call demo" className="pb-20 sm:pb-28">
        <Container size="wide">
          <ToolCallDemo />
          <p className="mt-5 max-w-3xl text-[13px] leading-relaxed text-subtle">
            An illustration with synthetic data. No tool is called, no repository exists and no
            credential is involved. The access levels shown are an example of a policy, not a
            default.
          </p>
        </Container>
      </section>

      <SplitSection
        id="call-title"
        eyebrow="One tool call"
        title="Checked, approved, executed, recorded."
        lead="The same path for every tool, whether it reads a file or opens a pull request."
      >
        <DefinitionList
          items={[
            {
              term: "Identity",
              status: "planned",
              detail:
                "Each agent role is its own identity. A request says which agent, in which run, on whose behalf.",
            },
            {
              term: "Scope and arguments",
              status: "planned",
              detail:
                "The request must stay inside the repository, workspace or environment the run was given, and its arguments must match the tool's published description.",
            },
            {
              term: "Policy",
              status: "planned",
              detail:
                "A fixed rule set decides: allow, ask a person, or refuse. A model cannot talk its way past it, and no prompt grants new permissions.",
            },
            {
              term: "Human approval",
              status: "planned",
              detail:
                "An approval covers one exact action with its arguments, expires, and is used once. The agent waits; it does not retry around the decision.",
            },
            {
              term: "Execution and record",
              status: "planned",
              detail:
                "ForgeMCP runs the tool with a short-lived, narrowly scoped credential that the agent never sees, then links the request, the decision, the approval and the real result.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="families-title"
        eyebrow="What can be connected"
        title="The tools a software team already has."
        lead="Planned connections, read-only first. Write access arrives per tool, after its own tests and approval rules."
      >
        <DefinitionList
          items={[
            {
              term: "Code",
              status: "planned",
              detail:
                "Git and GitHub, source repositories and workspace files: search, read, branch, commit and open pull requests under branch protection.",
            },
            {
              term: "Build and test",
              status: "planned",
              detail:
                "Development tools, builds, test suites and a browser for end-to-end checks, all inside the run's isolated workspace.",
            },
            {
              term: "Data and cloud",
              status: "planned",
              detail:
                "Read-only database queries and cloud discovery first. Changes to infrastructure go through a reviewed plan and an approval.",
            },
            {
              term: "Project, security and evidence",
              status: "planned",
              detail:
                "Tasks and milestones in the project workspace, security scans, and read-only, case-scoped queries over evidence. Agents cannot change or delete evidence.",
            },
            {
              term: "External services",
              status: "planned",
              detail:
                "Team chat, issue trackers and documentation tools through their own scoped authorization. Sending anything outside the organization needs approval.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection id="tools-limits-title" eyebrow="Limits" title="What ForgeMCP will not do.">
        <Callout tone="warning" title="Stated plainly">
          ForgeMCP is planned, and no integration exists today. It will not give an agent an
          unrestricted terminal on a production system, pass your own credentials to a tool, or
          treat the text a tool returns as instructions. A connected tool can still be wrong or
          compromised, which is why results are recorded and consequential actions need a person.
        </Callout>
        <p className="mt-6 text-sm leading-relaxed text-muted">
          Read more about approvals and policy in{" "}
          <Link className="text-accent underline underline-offset-2" href="/docs/governance">
            governance
          </Link>
          , and about where tools run in{" "}
          <Link className="text-accent underline underline-offset-2" href="/docs/backends">
            execution backends
          </Link>
          .
        </p>
      </SplitSection>

      <CtaBand />
    </>
  );
}
