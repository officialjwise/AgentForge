import type { Metadata } from "next";
import Link from "next/link";
import { ProjectWorkspaceDemo } from "@/components/demos/workspace/ProjectWorkspaceDemo";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Projects and collaboration",
  description:
    "The planned AgentForge project workspace: epics, tasks, milestones, boards, sprints and timelines linked to the engineering work, with people and AI agents on the same plan. Planned capability, shown as a concept.",
  path: "/product/projects",
});

export default function ProjectsPage() {
  return (
    <>
      <PageHero
        eyebrow="Projects and collaboration"
        status="planned"
        statusLabel="Planned, later phase"
        title="The plan and the work in the same place."
        lead="AgentForge is planned to include its own project workspace, so the people who decide what to build and the agents and engineers who build it share one plan, one record of decisions and one view of what is blocked."
      />

      <section aria-label="Project workspace concept preview" className="pb-20 sm:pb-28">
        <Container size="wide">
          <ProjectWorkspaceDemo />
          <p className="mt-5 max-w-3xl text-[13px] leading-relaxed text-subtle">
            A concept with synthetic data: the organization, the people, the project and every task
            are invented. Project management is scheduled for a later development phase and does not
            exist yet.
          </p>
        </Container>
      </section>

      <SplitSection
        id="planning-title"
        eyebrow="Planning"
        title="Structure that follows the work."
        lead="Enough structure to run a real project, connected to what is actually happening in the repository."
      >
        <DefinitionList
          items={[
            {
              term: "Workspaces and projects",
              status: "planned",
              detail:
                "An organization has workspaces; a workspace has projects, each with its repositories, environments, members and roles.",
            },
            {
              term: "Epics, stories, tasks and subtasks",
              status: "planned",
              detail:
                "Work is broken down from a requirement to the task that implements it, and every item keeps the link back to the requirement it serves.",
            },
            {
              term: "Milestones and timelines",
              status: "planned",
              detail:
                "Milestones with dates, a timeline of tasks, and dependencies between them, so a slipped task shows what else moves.",
            },
            {
              term: "Boards, sprints and backlog",
              status: "planned",
              detail:
                "A board by status, time-boxed sprints and an ordered backlog. Teams that do not work in sprints can use the board and the timeline alone.",
            },
            {
              term: "Linked engineering state",
              status: "planned",
              detail:
                "A task shows its branch, pull request, test results, review and approvals. Status comes from that linked work, not from a card being moved.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="collaboration-title"
        eyebrow="Collaboration"
        title="People and agents on one plan."
        lead="Agents are assigned work like anyone else, inside the permissions their role allows. People keep the decisions."
      >
        <DefinitionList
          items={[
            {
              term: "Assignments",
              status: "planned",
              detail:
                "A task can be assigned to a person or to an agent role, with a named person who reviews or approves the result.",
            },
            {
              term: "Comments and mentions",
              status: "planned",
              detail:
                "Discussion stays attached to the task, the design or the pull request it is about, and mentioning someone notifies them.",
            },
            {
              term: "Activity, notifications and approvals",
              status: "planned",
              detail:
                "One feed of what changed, and one inbox for what needs you: reviews, approvals, blocked work and mentions.",
            },
            {
              term: "AI summaries",
              status: "planned",
              detail:
                "A summary of progress, blockers and risks, generated from the linked records and labeled as generated. It states what it was built from, and it never replaces the records.",
            },
            {
              term: "Analytics",
              status: "planned",
              detail:
                "Progress by sprint and milestone, work in each status and time spent waiting for review or approval, drawn from the project's own records.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection id="projects-limits-title" eyebrow="Limits" title="What this is not, yet.">
        <Callout tone="warning" title="Stated plainly">
          None of this is built. It is planned for a later development phase, after the engineering
          platform it depends on, and the details will change as that work is designed. Nothing can
          be imported, created or shared from this page.
        </Callout>
        <p className="mt-6 text-sm leading-relaxed text-muted">
          An AI summary is a reading aid. It can be wrong or out of date, so it always names the
          records it used and the time it was generated. See how approvals work in{" "}
          <Link className="text-accent underline underline-offset-2" href="/docs/governance">
            governance
          </Link>
          , and how the work itself is done by the{" "}
          <Link className="text-accent underline underline-offset-2" href="/product/agents">
            agents
          </Link>
          .
        </p>
      </SplitSection>

      <CtaBand />
    </>
  );
}
