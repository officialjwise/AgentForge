import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { LifecycleDemo } from "@/components/demos/LifecycleDemo";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { productLinks } from "@/content/routes";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Platform",
  description:
    "AgentForge combines AI software engineering, cloud delivery, DevSecOps, observability and forensic readiness in one governed platform. Planned capabilities and their status.",
  path: "/product",
});

const MODULES = [
  {
    term: "ForgeSensor",
    meta: "C++20 · eBPF · libbpf",
    detail:
      "Native Linux runtime acquisition: process, file and network metadata for authorized workloads, with sequence numbers, drop counters and health reporting.",
  },
  {
    term: "ForgeForensics",
    meta: "C++ core · TypeScript API",
    detail:
      "Canonical evidence envelopes, signed batches, integrity verification, custody records, provenance graph and timeline reconstruction.",
  },
  {
    term: "ForgeIdentity",
    meta: "OIDC · TypeScript",
    detail:
      "Users, organizations, memberships, service identities, MFA, SSO and scoped authorization across every surface.",
  },
  {
    term: "ForgeCore",
    meta: "Python · provider SDKs",
    detail:
      "Our own agent runtime: provider-neutral model gateway, typed run state machine, context, plans, budgets and checkpoints.",
  },
  {
    term: "ForgeMCP",
    meta: "TypeScript · MCP SDK",
    detail:
      "MCP client and server registry with schema validation, pinned trusted servers, approvals and connector lifecycle.",
  },
  {
    term: "ForgeRuntime",
    meta: "Go · containers · VMs",
    detail:
      "Workspace provisioning, quotas, backend registration and switching, real process execution and cleanup.",
  },
  {
    term: "ForgeDeploy",
    meta: "Go · Terraform",
    detail:
      "Build once, sign, promote the same digest through environments, health checks, rollback and audit.",
  },
  {
    term: "ForgeShield",
    meta: "Policy · scanners",
    detail:
      "Policy enforcement, security scanning through licensed tools, runtime alerts and authorized incident actions.",
  },
  {
    term: "ForgeObserve",
    meta: "OpenTelemetry",
    detail:
      "Traces, metrics, diagnostics, availability and usage telemetry, kept separate from forensic evidence.",
  },
];

export default function ProductPage() {
  return (
    <>
      <PageHero
        eyebrow="Platform"
        status="planned"
        title="One platform for the whole software lifecycle."
        lead="AgentForge brings AI software engineering, cloud delivery, DevSecOps, observability and forensic readiness together, so the work and the evidence of the work live in one place."
      >
        <div className="flex flex-wrap gap-3">
          <ButtonLink href="#modules">See the modules</ButtonLink>
          <ButtonLink href="/docs/getting-started" variant="secondary">
            Read the concepts
          </ButtonLink>
        </div>
      </PageHero>

      <section aria-label="Lifecycle demo" className="pb-20 sm:pb-28">
        <Container size="wide">
          <LifecycleDemo />
        </Container>
      </section>

      <SplitSection
        id="modes-title"
        eyebrow="Full lifecycle or focused tasks"
        title="Proportional process, not ceremony."
        lead="A spelling fix does not need an SRS. Forge scales planning and risk gates to the change in front of it."
      >
        <DefinitionList
          items={[
            {
              term: "Full lifecycle",
              detail:
                "Discovery, requirements, design, UI and UX, infrastructure and security, implementation planning, build, review, deployment and operation, with an approval at each gate.",
            },
            {
              term: "Focused tasks",
              detail:
                "Bug fixes, reviews, refactors, explanations, tests and incident work, each with planning and risk gates proportional to what it touches.",
            },
            {
              term: "Versioned artifacts",
              detail:
                "SRS documents, designs, wireframes and plans are records with IDs, revisions, status, content hashes and approvals. Editing an approved artifact invalidates the approvals that depend on it.",
            },
            {
              term: "Previews are not approvals",
              detail:
                "Design previews render in a sandboxed origin with a restrictive content policy. Seeing a preview never counts as approving it.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="modules"
        eyebrow="Architecture"
        title="Modules with explicit boundaries."
        lead="Logical modules with typed contracts between them, not a promise that every box becomes its own service. All of them are planned; none has shipped yet."
      >
        <DefinitionList items={MODULES} />
      </SplitSection>

      <SplitSection
        id="explore-title"
        eyebrow="Explore"
        title="Go deeper by surface and capability."
      >
        <ul className="grid gap-3 sm:grid-cols-2">
          {productLinks
            .filter((l) => l.href !== "/product")
            .map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  className="group flex h-full items-start justify-between gap-4 rounded-xl border border-line bg-surface-1/50 p-5 transition-colors hover:border-line-strong hover:bg-surface-1"
                >
                  <span>
                    <span className="block font-medium text-fg">{l.label}</span>
                    <span className="mt-1 block text-sm text-muted">{l.description}</span>
                  </span>
                  <ArrowRight
                    aria-hidden="true"
                    className="mt-1 size-4 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-fg"
                  />
                </Link>
              </li>
            ))}
        </ul>
      </SplitSection>

      <CtaBand />
    </>
  );
}
