import type { Metadata } from "next";
import Link from "next/link";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { Callout } from "@/components/ui/Callout";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Trust, security and privacy",
  description:
    "How AgentForge approaches security, privacy and honest claims. No certifications are held today; this page explains the principles the platform is built on.",
  path: "/trust",
});

export default function TrustPage() {
  return (
    <>
      <PageHero
        eyebrow="Trust center"
        title="Trust is earned with evidence, not badges."
        lead="AgentForge holds no security certifications and makes no compliance claims today. This page explains the principles the platform is being built on and how this website handles your data."
      />

      <SplitSection
        id="website-title"
        eyebrow="This website"
        title="What this site does with your data."
        divider={false}
      >
        <DefinitionList
          items={[
            {
              term: "No third-party requests",
              detail:
                "Fonts, icons and images are served from this site. A content security policy blocks connections to other origins.",
            },
            {
              term: "No analytics or trackers",
              detail: "There are no analytics scripts, advertising tags or tracking cookies.",
            },
            {
              term: "No forms",
              detail:
                "Nothing on the site collects personal data. Sign-in, early access, contact and support explain why they are not open yet.",
            },
            {
              term: "Local preference only",
              detail:
                "Your theme choice is saved in your browser's local storage and never sent anywhere.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="principles-title"
        eyebrow="Platform principles"
        title="How the platform is designed."
      >
        <DefinitionList
          items={[
            {
              term: "Least privilege",
              detail:
                "Deny-by-default policy, scoped and short-lived credentials, and tenant scoping at every storage and transport boundary.",
            },
            {
              term: "Data minimization",
              detail:
                "No raw secrets, full prompts, source files or network payloads in evidence unless explicit scope, policy, encryption and retention justify it.",
            },
            {
              term: "Secrets stay server-side",
              detail:
                "Provider keys and credentials live in a secret manager, never in a client, a log or a customer artifact.",
            },
            {
              term: "Separation of duties",
              detail:
                "Evidence writers, readers and administrators are separate identities. Agents cannot approve their own work.",
            },
            {
              term: "Authorized testing only",
              detail:
                "Security testing targets owned or explicitly authorized environments with synthetic data.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="claims-title"
        eyebrow="Claims"
        title="What we will not say until it is true."
      >
        <Callout tone="warning" title="Not claimed today">
          No SOC 2, ISO 27001 or other certification. No uptime SLA. No legal admissibility of
          evidence. No guarantee that agent output is correct. Each claim will be made only after
          independent review, and dated.
        </Callout>
        <p className="mt-6 text-sm leading-relaxed text-muted">
          A coordinated vulnerability disclosure channel will be published here before the first
          public release. Draft policies:{" "}
          <Link className="text-accent underline underline-offset-2" href="/legal/privacy">
            privacy
          </Link>{" "}
          and{" "}
          <Link className="text-accent underline underline-offset-2" href="/legal/terms">
            terms
          </Link>
          .
        </p>
      </SplitSection>
    </>
  );
}
