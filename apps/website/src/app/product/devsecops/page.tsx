import type { Metadata } from "next";
import { GitBranch, KeyRound, Lock, PackageCheck, Plug, ScanSearch } from "lucide-react";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PipelineTerminal } from "@/components/demos/PipelineTerminal";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { FeatureGrid } from "@/components/sections/FeatureGrid";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "DevSecOps",
  description:
    "Planned AgentForge DevSecOps capabilities: deterministic policy, secure MCP gateway, protected Git workflow, scanning, signed supply chain and isolation.",
  path: "/product/devsecops",
});

export default function DevSecOpsPage() {
  return (
    <>
      <PageHero
        eyebrow="DevSecOps"
        status="planned"
        title="Security that runs with every change."
        lead="Policy, isolation, scanning and supply-chain provenance are part of how agents work, from the first tool call to the last deployment."
      />

      <section aria-label="Verify pipeline demo" className="pb-12 sm:pb-16">
        <Container size="wide">
          <PipelineTerminal />
        </Container>
      </section>

      <section aria-label="Security capabilities" className="pb-20 sm:pb-28">
        <Container size="wide">
          <FeatureGrid
            features={[
              {
                icon: Lock,
                title: "Deny by default",
                body: "Every externally consequential action passes a deterministic policy decision before it runs. A model cannot override policy.",
                status: "planned",
              },
              {
                icon: Plug,
                title: "Secure MCP gateway",
                body: "Pinned trusted servers, schema and version validation, restricted filesystem roots and no raw shell through privileged connectors.",
                status: "planned",
              },
              {
                icon: GitBranch,
                title: "Protected Git",
                body: "Short-lived, repository-scoped tokens; merges bound to the expected head SHA and checks; no force-push by default.",
                status: "planned",
              },
              {
                icon: ScanSearch,
                title: "Scanning through adapters",
                body: "Licensed dependency, secret, static and container scanners. Findings carry source, severity, evidence and remediation.",
                status: "planned",
              },
              {
                icon: PackageCheck,
                title: "Signed supply chain",
                body: "Artifact signing, SBOMs and SLSA-style provenance, so a deployment can be traced back to reviewed source.",
                status: "planned",
              },
              {
                icon: KeyRound,
                title: "Secret broker",
                body: "No ambient cloud credentials in workspaces. Credentials are brokered, scoped and short-lived.",
                status: "planned",
              },
            ]}
          />
        </Container>
      </section>

      <SplitSection
        id="approvals-title"
        eyebrow="Approvals"
        title="An approval means exactly one thing."
        lead="Approvals are bound to the action, so they cannot be replayed or stretched to cover something else."
      >
        <DefinitionList
          items={[
            {
              term: "Bound to the action",
              detail:
                "Tool, schema version, normalized arguments, tenant, resource, environment, expiry and a one-time nonce.",
            },
            {
              term: "Re-checked at execution",
              detail:
                "Policy is evaluated again immediately before the action runs, and the outcome is recorded as evidence.",
            },
            {
              term: "Separation of duties",
              detail:
                "Required human reviews stay required. Agents cannot approve their own work or raise their own privileges.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="isolation-title"
        eyebrow="Isolation"
        title="Untrusted code runs in a sandbox."
        lead="Generated code is treated as untrusted until reviewed, and a container alone is not considered enough for hostile code."
      >
        <DefinitionList
          items={[
            {
              term: "Sandbox defaults",
              detail:
                "Non-root, read-only root where compatible, resource quotas, egress denied by default, hard timeouts.",
            },
            {
              term: "Stronger boundaries",
              detail:
                "VM or hardened sandbox backends are used for hostile code once validated, with coverage differences reported.",
            },
            {
              term: "Prompt injection",
              detail:
                "Repository content, web pages and tool output are treated as data. Embedded instructions are never followed as commands.",
            },
            {
              term: "Authorized testing only",
              detail:
                "Security testing runs against owned or explicitly authorized targets. No scanning of arbitrary external sites.",
            },
          ]}
        />
      </SplitSection>

      <CtaBand />
    </>
  );
}
