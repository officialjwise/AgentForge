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
import { StatusBadge } from "@/components/ui/StatusBadge";
import { moduleGroups, platformModules } from "@/content/modules";
import { productLinks } from "@/content/routes";
import { pageMetadata } from "@/lib/metadata";
import { site } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Platform",
  description:
    "AgentForge, developed by J-Wise Tech Solutions, brings project planning, AI software engineering, delivery, security, observability and forensic readiness into one governed platform. Planned capabilities and their status.",
  path: "/product",
});

export default function ProductPage() {
  return (
    <>
      <PageHero
        eyebrow="Platform"
        status="planned"
        title="One platform for the whole software lifecycle."
        lead="AgentForge brings project planning, AI software engineering, delivery, security, observability and forensic readiness together, so the plan, the work and the evidence of the work live in one place."
      >
        <div className="flex flex-wrap gap-3">
          <ButtonLink href="#modules">See the modules</ButtonLink>
          <ButtonLink href="/docs/getting-started" variant="secondary">
            Read the concepts
          </ButtonLink>
        </div>
        <p className="mt-6 font-mono text-[11px] tracking-[0.12em] text-subtle uppercase">
          Developed by <span className="text-muted">{site.owner}</span>
        </p>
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
        eyebrow="The platform map"
        title={`${platformModules.length} modules, each with one job.`}
        lead="The platform is organized by responsibility, with clear boundaries between the parts. All of them are planned; none has shipped yet."
      >
        <div className="space-y-11">
          {moduleGroups.map((group) => (
            <div key={group.id}>
              <h3 className="text-[15px] font-medium text-fg">{group.title}</h3>
              <p className="mt-1 text-sm text-muted">{group.summary}</p>
              <ul className="mt-4 divide-y divide-line border-y border-line">
                {group.modules.map((m) => (
                  <li
                    key={m.name}
                    className="grid gap-x-6 gap-y-1.5 py-4 sm:grid-cols-[148px_minmax(0,1fr)_auto] sm:items-baseline"
                  >
                    <span className="text-[15px] font-medium text-fg">
                      {m.href ? (
                        <Link
                          href={m.href}
                          className="underline decoration-line-strong underline-offset-4 hover:decoration-fg"
                        >
                          {m.name}
                        </Link>
                      ) : (
                        m.name
                      )}
                    </span>
                    <span className="text-[14px] leading-relaxed text-muted">{m.line}</span>
                    <StatusBadge status="planned" className="justify-self-start" />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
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
