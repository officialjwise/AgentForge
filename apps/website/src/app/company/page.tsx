import type { Metadata } from "next";
import Link from "next/link";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { Callout } from "@/components/ui/Callout";
import { pageMetadata } from "@/lib/metadata";
import { site } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Company",
  description: `AgentForge is developed by ${site.owner}: a governed AI software engineering platform. What the company is doing, how it builds and what it will not claim.`,
  path: "/company",
});

export default function CompanyPage() {
  return (
    <>
      <PageHero
        eyebrow="Company"
        title="Building software that can account for itself."
        lead={`AgentForge is developed by ${site.owner}. It is proprietary software and still in development. This page says what we are building and how, without numbers we cannot back up.`}
      />

      <SplitSection
        id="building-title"
        eyebrow="What we are building"
        title="One platform for the whole software lifecycle."
        divider={false}
      >
        <p className="text-[15.5px] leading-relaxed text-muted">
          AgentForge is designed to take software from an idea to production with specialized AI
          agents working inside deterministic policy, human approvals and independent evidence. The
          differentiator is forensic readiness by design: the platform is meant to connect a task, a
          model call, a tool action, a commit, a build, a deployment and a runtime event, and to
          show how each link was established.
        </p>
        <p className="mt-4 text-[15.5px] leading-relaxed text-muted">
          The work is organized into numbered phases with written acceptance gates. The public
          website is the first phase; the runtime sensor and the forensic engine follow. See{" "}
          <Link href="/blog/building-in-phases" className="text-fg underline underline-offset-4">
            Building in phases
          </Link>{" "}
          and the{" "}
          <Link href="/changelog" className="text-fg underline underline-offset-4">
            changelog
          </Link>{" "}
          for what has actually shipped.
        </p>
      </SplitSection>

      <SplitSection
        id="principles-title"
        eyebrow="How we work"
        title="Principles we hold ourselves to."
      >
        <DefinitionList
          items={[
            {
              term: "Evidence over assertion",
              detail:
                "No feature is called available until it is built, tested and approved. Tests, benchmarks and releases are reported as they actually happened.",
            },
            {
              term: "Governed, not blindly autonomous",
              detail:
                "Agents propose actions; deterministic policy and the right people decide. No prompt can grant an agent new permissions.",
            },
            {
              term: "Honest limits",
              detail:
                "Coverage gaps, unsupported platforms and residual risks are stated plainly, including what a compromised host can hide.",
            },
            {
              term: "Original work",
              detail:
                "Our product, brand and code are our own. We use mature, license-compatible components and respect every upstream license.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection id="facts-title" eyebrow="Facts" title="What we can say today.">
        <DefinitionList
          items={[
            { term: "Developed by", detail: site.owner },
            {
              term: "Product stage",
              detail: "In development. Private preview of this website only.",
            },
            { term: "Customers", detail: "None yet. We do not show customer logos or quotes." },
            { term: "Certifications", detail: "None held. See the trust center for our approach." },
          ]}
        />
        <Callout className="mt-8" title="Want to talk?">
          Contact and early access are not open yet. The{" "}
          <Link href="/contact" className="text-fg underline underline-offset-4">
            contact page
          </Link>{" "}
          explains why and what will happen when they are.
        </Callout>
      </SplitSection>
    </>
  );
}
