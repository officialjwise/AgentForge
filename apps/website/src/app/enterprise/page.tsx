import type { Metadata } from "next";
import { Building2, Cloud, FileLock2, Gauge, Laptop, ServerCog, Users } from "lucide-react";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { FeatureGrid } from "@/components/sections/FeatureGrid";
import { ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Enterprise",
  description:
    "Planned AgentForge enterprise capabilities: SSO, roles, tenant isolation, deployment options, protected evidence, audit exports and administrative controls.",
  path: "/enterprise",
});

export default function EnterprisePage() {
  return (
    <>
      <PageHero
        eyebrow="Enterprise"
        status="planned"
        title="AI engineering your security team can sign off on."
        lead="Identity, tenancy, policy, audit and evidence are designed in from the first commit, so adopting agents does not mean giving up control or visibility."
      >
        <div className="flex flex-wrap gap-3">
          <ButtonLink href="/contact">Talk to us</ButtonLink>
          <ButtonLink href="/trust" variant="secondary">
            Trust and security
          </ButtonLink>
        </div>
      </PageHero>

      <section aria-label="Enterprise controls" className="pb-20 sm:pb-28">
        <Container size="wide">
          <FeatureGrid
            features={[
              {
                icon: Users,
                title: "Identity and roles",
                body: "OIDC single sign-on, MFA, service accounts and roles at organization, project, environment and case level.",
                status: "planned",
              },
              {
                icon: Building2,
                title: "Tenant isolation",
                body: "Tenant scoping at the API, storage, queue and cache boundaries, with isolation tests as a release gate.",
                status: "planned",
              },
              {
                icon: Gauge,
                title: "Budgets and quotas",
                body: "Per-tenant and per-run cost quotas, token budgets, concurrency limits and hard spending caps.",
                status: "planned",
              },
              {
                icon: FileLock2,
                title: "Evidence and audit",
                body: "Protected evidence vault, custody records, audit exports, retention policies and legal hold workflows.",
                status: "planned",
              },
              {
                icon: ServerCog,
                title: "Admin controls",
                body: "Provider and region restrictions, approval policies, connector allowlists and least-privilege administration.",
                status: "planned",
              },
              {
                icon: Cloud,
                title: "Separate accounts",
                body: "Enterprise deployments separate control, execution, production and evidence accounts and keys.",
                status: "planned",
              },
            ]}
          />
        </Container>
      </section>

      <SplitSection
        id="deploy-title"
        eyebrow="Deployment options"
        title="Run it where your policies require."
      >
        <DefinitionList
          items={[
            {
              term: "Managed cloud",
              meta: "AWS first",
              status: "planned",
              detail:
                "Hosted by J-Wise Tech Solutions with private networking, restricted egress, short-lived credentials and a separate evidence account.",
            },
            {
              term: "Self-hosted enterprise",
              meta: "Your infrastructure",
              status: "planned",
              detail:
                "Deploy the control plane and execution backends in your own environment with your identity provider and key management.",
            },
            {
              term: "Local execution",
              meta: "Individual workflows",
              status: "planned",
              detail:
                "Local-first use on a developer machine with explicit workspace authorization and clearly different guarantees.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="commitments-title"
        eyebrow="What we will and will not claim"
        title="No certification or SLA before it is real."
      >
        <Callout title="Honest by default">
          AgentForge does not hold compliance certifications today and does not offer an SLA.
          Service objectives, recovery targets and compliance claims will be published only after
          measurement and independent review. Pilot programs will be announced on the changelog.
        </Callout>
        <div className="mt-6 flex items-center gap-3 rounded-xl border border-line bg-surface-1/50 p-5">
          <Laptop aria-hidden="true" className="size-5 shrink-0 text-accent" strokeWidth={1.7} />
          <p className="text-sm leading-relaxed text-muted">
            Evaluating AgentForge for your organization? The{" "}
            <a className="text-accent underline underline-offset-2" href="#deploy-title">
              deployment options
            </a>{" "}
            and the documentation describe the planned architecture in detail.
          </p>
        </div>
      </SplitSection>

      <CtaBand
        title="Plan your evaluation early."
        lead="Enterprise conversations are not open yet. The contact page explains what to expect and when."
      />
    </>
  );
}
