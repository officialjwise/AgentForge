import type { Metadata } from "next";
import { BackendSwitcher } from "@/components/demos/BackendSwitcher";
import { DashboardDevices } from "@/components/demos/DeviceShowcase";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Forge Web and cloud",
  description:
    "Forge Web is the planned organization workspace for runs, backends, deployments, automations, investigations and audit, with AWS as the first managed cloud.",
  path: "/product/cloud",
});

const AUTOMATIONS = [
  "Issue to pull request",
  "Pull request review assistant",
  "Repository event monitor",
  "Scheduled dependency review",
  "CI failure triage",
  "Scheduled security posture review",
  "Cloud deployment approval workflow",
  "Incident alert to case",
  "Evidence integrity verification",
];

export default function CloudPage() {
  return (
    <>
      <PageHero
        eyebrow="Forge Web and cloud"
        status="planned"
        title="Your engineering organization, in one workspace."
        lead="Review tasks, repositories, design artifacts and agent runs. Switch backends, approve deployments, manage automations, run investigations and control roles, budgets and audit from the browser."
      />

      <section
        aria-label="Forge Web on tablet and phone, concept preview"
        className="pb-16 sm:pb-20"
      >
        <Container size="wide">
          <DashboardDevices />
        </Container>
      </section>

      <section aria-label="Backend switching demo" className="pb-20 sm:pb-28">
        <Container size="default">
          <BackendSwitcher />
        </Container>
      </section>

      <SplitSection
        id="delivery-title"
        eyebrow="Cloud delivery"
        title="Build once. Promote the same digest."
        lead="Deployments are planned, reviewed and approved per environment. Nothing reaches production automatically."
      >
        <DefinitionList
          items={[
            {
              term: "Change plans",
              detail:
                "Environment, diff, cost and risk are shown before an approval, including the infrastructure plan hash.",
            },
            {
              term: "Signed artifacts",
              detail:
                "Artifacts are signed with SBOM and provenance attached, then promoted by digest with health checks and smoke tests.",
            },
            {
              term: "Rollback",
              detail:
                "Rollback by digest through an explicit, approved action. History is never rewritten to hide what happened.",
            },
            {
              term: "AWS first",
              detail:
                "The first managed cloud is AWS, starting with a reviewed test environment. Other providers come through provider interfaces, not speculative implementations.",
            },
            {
              term: "Cost controls",
              detail:
                "Budget alerts, resource tags, hard limits and idle teardown. No automatic cloud spending.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="automations-title"
        eyebrow="Automations"
        title="Schedules and events, with the same gates."
        lead="Automations are versioned records with an owner, trigger, scope, limits and approval policy. They run deterministic code where judgment is not needed."
      >
        <ul className="grid gap-2 sm:grid-cols-2">
          {AUTOMATIONS.map((a) => (
            <li
              key={a}
              className="rounded-xl border border-line bg-surface-1/50 px-4 py-3 text-[14.5px] text-fg/90"
            >
              {a}
            </li>
          ))}
        </ul>
        <p className="mt-5 text-sm leading-relaxed text-muted">
          GitHub first, with signed and deduplicated webhooks. Slack, Linear and Notion come later
          through scoped OAuth, webhooks or MCP. No external message, merge, deployment or
          containment happens without the applicable approval.
        </p>
      </SplitSection>

      <CtaBand />
    </>
  );
}
