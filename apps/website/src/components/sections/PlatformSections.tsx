import { ArrowRight } from "lucide-react";
import Link from "next/link";
import {
  DeferredDeployFlowDemo,
  DeferredToolCallDemo,
  DeferredWorkspaceDemo,
} from "@/components/demos/DeferredDemos";
import { ForgeIdeDemo } from "@/components/demos/forge-ide/ForgeIdeDemo";
import { Section, SectionHeading } from "@/components/ui/Section";

/* Homepage sections for planning, building, tools and delivery. Together with the sections in
   HomeSections.tsx they follow the lifecycle: plan, design, build, connect, govern, deliver,
   investigate. */

function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="group inline-flex items-center gap-1.5 text-sm font-medium text-fg underline-offset-4 hover:underline"
    >
      {children}
      <ArrowRight
        aria-hidden="true"
        className="size-3.5 transition-transform group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/** Three short statements under a demo, separated by hairlines. */
function Points({ items }: { items: Array<[string, string]> }) {
  return (
    <ul className="mt-10 grid gap-x-10 gap-y-6 border-t border-line pt-8 sm:grid-cols-3">
      {items.map(([title, body]) => (
        <li key={title}>
          <p className="text-[15px] font-medium text-fg">{title}</p>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{body}</p>
        </li>
      ))}
    </ul>
  );
}

export function WorkspaceSection() {
  return (
    <Section
      id="plan"
      labelledBy="plan-title"
      divider
      containerSize="wide"
      className="scroll-mt-16"
    >
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="plan-title"
          eyebrow="Plan and collaborate"
          title="The plan, the people and the agents in one workspace."
          lead="Projects, epics, tasks and milestones sit next to the engineering work they describe, so a task shows its pull request, its tests and its approvals. People and agents are assigned side by side, and an AI summary tells the team what changed and what is blocked."
        />
        <TextLink href="/product/projects">Projects and collaboration</TextLink>
      </div>
      <div className="mt-12">
        <DeferredWorkspaceDemo />
      </div>
      <Points
        items={[
          [
            "Plans linked to the work",
            "Boards, sprints, backlogs and timelines with dependencies. A task is done when its linked work is, not when someone drags a card.",
          ],
          [
            "People and agents together",
            "Assignments, comments, mentions, notifications and approvals in one place, with a clear record of who decided what.",
          ],
          [
            "Planned for a later phase",
            "Project management is on the roadmap for a later development phase. What you see here is a concept with synthetic data.",
          ],
        ]}
      />
    </Section>
  );
}

export function BuildSection() {
  return (
    <Section
      id="build"
      labelledBy="build-title"
      divider
      containerSize="wide"
      className="overflow-x-clip"
    >
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="build-title"
          eyebrow="Build and verify"
          title="Real edits, real commands, real test results."
          lead="An agent works on a branch in an isolated workspace. It edits files, runs the tests, reads the failures, fixes them and runs the tests again. You review the diff and approve it before anything merges."
        />
        <TextLink href="/product/ide">Forge IDE</TextLink>
      </div>
      <div className="relative mt-12">
        <div
          aria-hidden="true"
          className="absolute -inset-x-6 -top-8 bottom-24 -z-10 rounded-[28px] bg-gradient-to-b from-accent/[0.08] to-transparent blur-2xl"
        />
        <ForgeIdeDemo />
      </div>
    </Section>
  );
}

export function IntegrationsSection() {
  return (
    <Section id="tools" labelledBy="tools-title" divider containerSize="wide">
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="tools-title"
          eyebrow="Tools with boundaries"
          title="Every tool call is checked before it runs."
          lead="ForgeMCP connects agents to repositories, build and test tools, browsers, databases, cloud accounts and the services your team already uses. Each request is checked for identity, scope, arguments and policy, and the sensitive ones wait for a person."
        />
        <TextLink href="/product/integrations">Tools and integrations</TextLink>
      </div>
      <div className="mt-12">
        <DeferredToolCallDemo />
      </div>
    </Section>
  );
}

export function DeliverySection() {
  return (
    <Section id="deliver" labelledBy="deliver-title" divider containerSize="wide">
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="deliver-title"
          eyebrow="Deliver"
          title="Build once, verify, then promote the same artifact."
          lead="ForgeDeploy takes reviewed code through tests, a security scan and a signed build, then promotes that exact artifact from staging to production after a person approves it. Health checks watch the rollout, and going back is one approved step."
        />
        <TextLink href="/product/deploy">Delivery and releases</TextLink>
      </div>
      <div className="mt-12">
        <DeferredDeployFlowDemo />
      </div>
      <Points
        items={[
          [
            "A release you can explain",
            "The review, the test results, the scan, the artifact and the approval are linked to the release that used them.",
          ],
          [
            "Observability built in",
            "ForgeObserve follows health, errors and latency during and after a rollout, and raises an alert when something drifts.",
          ],
          [
            "Production needs a person",
            "Agents prepare and propose. A named approver decides what reaches production, for one exact artifact.",
          ],
        ]}
      />
    </Section>
  );
}
