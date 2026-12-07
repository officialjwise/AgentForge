import type { Metadata } from "next";
import Link from "next/link";
import { ForensicsShowcase } from "@/components/demos/forensics/ForensicsShowcase";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Forensic readiness",
  description:
    "AgentForge is designed for forensic readiness: independently collected evidence, signed batches, chain of custody and provenance with explicit uncertainty. Planned capability.",
  path: "/product/forensics",
});

export default function ForensicsPage() {
  return (
    <>
      <PageHero
        eyebrow="Forensic readiness"
        status="planned"
        title="Know what happened, and how sure you can be."
        lead="AgentForge is designed to correlate a human task, a model call, an agent tool action, a code revision, a build artifact, a deployment and a runtime event with independently collected evidence and explicit uncertainty."
      />

      <section aria-label="Forensic readiness concept previews" className="pb-20 sm:pb-28">
        <Container size="wide">
          <ForensicsShowcase />
          <p className="mt-5 max-w-3xl text-[13px] leading-relaxed text-subtle">
            Simulated data. ForgeSensor and ForgeForensics are in design; nothing on this page is
            collected from a real system, and no record shown is real evidence.
          </p>
        </Container>
      </section>

      <SplitSection
        id="sensor-title"
        eyebrow="ForgeSensor"
        title="System-level telemetry, collected independently."
        lead="ForgeSensor records runtime activity on the machines where work runs, scoped to authorized workloads, so there is a record that does not depend on what an agent says it did."
      >
        <DefinitionList
          items={[
            {
              term: "What it observes",
              status: "planned",
              detail:
                "Process starts and exits first, then selected file and network connection metadata for allowlisted workspaces. Not all file reads, writes or network traffic, and no payloads.",
            },
            {
              term: "Health and loss",
              detail:
                "Collection status and visibility limits are part of the record: sequence numbers, dropped-event counts, unsupported collection points, backpressure, heartbeats and degraded-mode reporting. It never substitutes synthetic events for real ones.",
            },
            {
              term: "Minimal privilege",
              detail:
                "The collector asks for the narrowest permissions the host allows, and the small privileged part is separated from event processing where possible.",
            },
            {
              term: "Validation",
              detail:
                "Live collection is tested only in a dedicated, isolated lab with synthetic workloads, never on shared production hosts.",
            },
            {
              term: "Where it runs",
              status: "planned",
              detail:
                "Linux hosts first. Other operating systems are not covered, and each backend states whether runtime evidence is available for it.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="integrity-title"
        eyebrow="Integrity and custody"
        title="Evidence you can verify without trusting us."
        lead="Integrity, authenticity and transport security are kept distinct, and verification works offline."
      >
        <DefinitionList
          items={[
            {
              term: "Canonical envelope",
              detail:
                "A versioned evidence contract with tenant, source, collector, sequence, times, identities, resource references, classification, hashes and coverage indicators. Unknown fields stay unknown.",
            },
            {
              term: "Signed and chained",
              detail:
                "Canonical serialization, domain-separated SHA-256 hashing, signed batches and per-source hash chains with external checkpoints.",
            },
            {
              term: "Chain of custody",
              detail:
                "Acquisition, transfer, verification, access, derivation, export, hold and disposition are recorded with actor, time, reason and hashes.",
            },
            {
              term: "Protected vault",
              detail:
                "Retention-controlled storage with separate writer, reader and administrator identities, audited reads and legal hold.",
            },
            {
              term: "Provenance graph",
              detail:
                "Typed relationships marked observed, corroborated, inferred or unknown, with supporting evidence IDs and confidence. AI never edits evidence.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="limits-title"
        eyebrow="Limits"
        title="What forensic readiness does not mean."
      >
        <Callout tone="warning" title="Stated plainly">
          A fully compromised host or operating system can falsify or suppress events, and signing
          cannot make a dishonest source truthful. Sequence gaps can indicate omission but cannot
          prove every loss. AgentForge will not claim legal admissibility or perfect attribution; it
          supports documented chain of custody for review by qualified investigators.
        </Callout>
        <p className="mt-6 text-sm leading-relaxed text-muted">
          This website collects no forensic evidence. Read the{" "}
          <Link className="text-accent underline underline-offset-2" href="/docs/coverage-limits">
            coverage limits
          </Link>{" "}
          documentation for more.
        </p>
      </SplitSection>

      <CtaBand />
    </>
  );
}
