import type { Metadata } from "next";
import Link from "next/link";
import { DeployFlowDemo } from "@/components/demos/DeployFlowDemo";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Delivery and releases",
  description:
    "ForgeDeploy is the planned AgentForge release path: reviewed code is tested, scanned, built once and signed, then the same artifact is promoted through environments with a human approval, health checks and rollback. Planned capability.",
  path: "/product/deploy",
});

export default function DeployPage() {
  return (
    <>
      <PageHero
        eyebrow="ForgeDeploy: delivery and releases"
        status="planned"
        title="From an approved change to a release you can trust."
        lead="ForgeDeploy is the planned path from reviewed code to production. The artifact that passed the tests and the security scan is the one that ships, a person approves it for each environment, and going back is a prepared step, not an emergency."
      />

      <section aria-label="Governed release demo" className="pb-20 sm:pb-28">
        <Container size="wide">
          <DeployFlowDemo />
          <p className="mt-5 max-w-3xl text-[13px] leading-relaxed text-subtle">
            An illustration with synthetic data. The service, the versions, the health figures and
            the approvals are invented, and the rollback button changes only this page.
          </p>
        </Container>
      </section>

      <SplitSection
        id="pipeline-title"
        eyebrow="The release path"
        title="Nine steps, each with a record."
        lead="Review, tests, security scan, build, artifact verification, staging, release approval, production rollout and monitoring."
      >
        <DefinitionList
          items={[
            {
              term: "Review, tests and scan",
              status: "planned",
              detail:
                "A release starts from a reviewed change. Tests run in an isolated workspace and the security scan reports findings with their severity. A failed gate stops the release.",
            },
            {
              term: "Build once, verify",
              status: "planned",
              detail:
                "The service is built one time. The artifact is signed and gets a list of everything it contains, and every later step checks that it is still the same artifact.",
            },
            {
              term: "Environments",
              status: "planned",
              detail:
                "Development, staging and production are separate, each with its own approvals and credentials. The same artifact moves forward; nothing is rebuilt on the way.",
            },
            {
              term: "Release approval",
              status: "planned",
              detail:
                "A named person approves one exact artifact for one environment, after seeing what changes, what it may cost and what the risks are. Agents cannot approve a production release.",
            },
            {
              term: "Rollout and rollback",
              status: "planned",
              detail:
                "Traffic moves in stages while health checks and smoke tests run. A rollback redeploys the previous verified artifact, with its own approval and its own record.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="observe-title"
        eyebrow="After the release"
        title="Watch it, and keep the record."
        lead="A release is not finished when the rollout ends."
      >
        <DefinitionList
          items={[
            {
              term: "Observability",
              status: "planned",
              detail:
                "ForgeObserve follows health, error rate, latency and usage for each release, and raises alerts when they drift from what the previous version did.",
            },
            {
              term: "Release history",
              status: "planned",
              detail:
                "Every release keeps its change, test results, scan, artifact, approver, rollout and any rollback, so the question of what is running, and why, has an answer.",
            },
            {
              term: "From alert to investigation",
              status: "planned",
              detail:
                "When something unexpected happens after a release, the release record is the starting point for the investigation, linked to the runtime evidence.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="deploy-limits-title"
        eyebrow="Limits"
        title="What ForgeDeploy does not promise."
      >
        <Callout tone="warning" title="Stated plainly">
          ForgeDeploy is planned and deploys nothing today. A managed cloud on AWS is the first
          target; other targets are not committed. Health checks reduce the risk of a bad release
          but cannot rule it out, and no uptime figure or service level is claimed before it has
          been measured.
        </Callout>
        <p className="mt-6 text-sm leading-relaxed text-muted">
          See how supply-chain controls fit in{" "}
          <Link className="text-accent underline underline-offset-2" href="/product/devsecops">
            DevSecOps
          </Link>{" "}
          and how an incident is examined in{" "}
          <Link className="text-accent underline underline-offset-2" href="/product/forensics">
            forensic readiness
          </Link>
          .
        </p>
      </SplitSection>

      <CtaBand />
    </>
  );
}
