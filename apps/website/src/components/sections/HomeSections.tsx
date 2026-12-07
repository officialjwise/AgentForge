import {
  ArrowRight,
  Check,
  FileLock2,
  GitBranch,
  KeyRound,
  Layers,
  Monitor,
  PackageCheck,
  Puzzle,
  ScanSearch,
  ScrollText,
  SquareTerminal,
  Users,
} from "lucide-react";
import Link from "next/link";
import { Mark } from "@/components/brand/Logo";
import { AgentOrbit } from "@/components/demos/AgentOrbit";
import { ApprovalDemo } from "@/components/demos/ApprovalDemo";
import { BackendSwitcher } from "@/components/demos/BackendSwitcher";
import { CliDemo } from "@/components/demos/CliDemo";
import { DesignStudioDemo } from "@/components/demos/design-studio/DesignStudioDemo";
import { DeviceShowcase } from "@/components/demos/DeviceShowcase";
import { DeferredForensicsShowcase } from "@/components/demos/DeferredDemos";
import { LifecycleDemo } from "@/components/demos/LifecycleDemo";
import { PipelineTerminal } from "@/components/demos/PipelineTerminal";
import { ButtonLink } from "@/components/ui/Button";
import { Section, SectionHeading } from "@/components/ui/Section";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { faq } from "@/content/faq";
import { Faq } from "./Faq";
import { FeatureGrid } from "./FeatureGrid";
import { PhaseList } from "./PhaseList";
import { PricingCards } from "./PricingCards";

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

const differences: Array<[string, string, string]> = [
  [
    "Starting point",
    "A prompt in a chat box",
    "A clarified brief, versioned requirements and an approved design",
  ],
  [
    "Execution",
    "Suggestions you copy, paste and run yourself",
    "Real commands in an isolated workspace, with bounded output and exit codes",
  ],
  [
    "Authority",
    "Whatever the editor session happens to allow",
    "Deterministic policy, scoped grants and approvals bound to one exact action",
  ],
  [
    "Verification",
    "The model reports that the tests pass",
    "Tests actually run; failures are diagnosed, fixed and run again",
  ],
  [
    "Record",
    "A chat history",
    "Linked evidence from task to model call, commit, build, deployment and runtime",
  ],
  [
    "Scope",
    "The file in front of you",
    "Requirements, architecture, UI, code, tests, review, delivery and operations",
  ],
];

export function DifferenceSection() {
  return (
    <Section labelledBy="difference-title" divider containerSize="wide">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div className="lg:sticky lg:top-24 lg:self-start lg:pt-2">
          <SectionHeading
            id="difference-title"
            eyebrow="Why AgentForge"
            title="Not another code generator."
            lead="Code assistants help one person type faster. AgentForge is designed to run engineering work the way a disciplined team does, with the controls an organization needs before it can trust an agent with real systems."
          />
          <p className="mt-6 text-[13px] leading-relaxed text-subtle">
            The right-hand column describes the planned design. Each capability is labeled with its
            status across this site.
          </p>
        </div>
        <div className="panel overflow-hidden">
          <div className="grid grid-cols-[minmax(0,1fr)] border-b border-line text-[12px] sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1.25fr)]">
            <span className="hidden px-5 py-3 text-subtle sm:block" />
            <span className="hidden px-5 py-3 font-mono tracking-wide text-subtle uppercase sm:block">
              Typical code assistant
            </span>
            <span className="flex items-center gap-2 border-line bg-accent-soft px-5 py-3 font-mono tracking-wide text-accent uppercase sm:border-l">
              <Mark className="size-3.5" />
              AgentForge
            </span>
          </div>
          <ul>
            {differences.map(([label, typical, forge], i) => (
              <li
                key={label}
                data-reveal=""
                style={{ "--reveal-delay": `${i * 70}ms` } as React.CSSProperties}
                className="group grid grid-cols-[minmax(0,1fr)] border-b border-line last:border-b-0 sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1.25fr)]"
              >
                <span className="px-5 pt-4 text-[13px] font-medium text-fg sm:py-5">{label}</span>
                <span className="px-5 pt-1.5 text-[14px] leading-relaxed text-subtle line-through decoration-line-strong sm:py-5 sm:no-underline">
                  <span className="sr-only">Typical code assistant: </span>
                  {typical}
                </span>
                <span className="flex items-start gap-2.5 border-line bg-accent-soft/40 px-5 pt-2 pb-4 text-[14px] leading-relaxed text-fg transition-colors group-hover:bg-accent-soft sm:border-l sm:py-5">
                  <Check
                    aria-hidden="true"
                    className="mt-1 size-3.5 shrink-0 text-accent"
                    strokeWidth={2.5}
                  />
                  <span>
                    <span className="sr-only">AgentForge: </span>
                    {forge}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}

export function AgentsSection() {
  return (
    <Section labelledBy="agents-title" divider containerSize="wide" className="overflow-hidden">
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="agents-title"
          eyebrow="Specialized agents"
          title="A team of agents with real boundaries."
          lead="Analysts, architects, designers, engineers, testers, reviewers, security, operations and forensic investigators work under one coordinator. Each is a separate identity with its own permissions, not a different prompt."
        />
        <TextLink href="/product/agents">Meet the agents</TextLink>
      </div>
      <div className="mt-14">
        <AgentOrbit />
      </div>
    </Section>
  );
}

export function LifecycleSection() {
  return (
    <Section
      id="lifecycle"
      labelledBy="lifecycle-title"
      containerSize="wide"
      className="scroll-mt-16"
    >
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="lifecycle-title"
          eyebrow="One governed lifecycle"
          title="From an idea to production, one approved stage at a time."
          lead="Describe an idea or point at an issue. Forge clarifies the goal, writes the requirements and the design, and only then builds, with an approval gate at every stage that changes something real."
        />
        <TextLink href="/docs/lifecycle">How the lifecycle works</TextLink>
      </div>
      <div className="mt-12">
        <LifecycleDemo />
      </div>
    </Section>
  );
}

export function DesignSection() {
  return (
    <Section labelledBy="design-title" divider containerSize="wide">
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="design-title"
          eyebrow="Design before code"
          title="Requirements, architecture and interface, approved before anything is built."
          lead="Each design artifact is a versioned record with an ID, a status, its linked requirements and its reviews. Previews are not approvals, and editing an approved artifact invalidates the approvals that depend on it."
        />
        <TextLink href="/product/agents">Who does the design work</TextLink>
      </div>
      <div className="mt-12">
        <DesignStudioDemo />
      </div>
    </Section>
  );
}

export function GovernanceSection() {
  return (
    <Section labelledBy="governance-title" divider containerSize="wide">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div className="lg:sticky lg:top-24 lg:self-start lg:pt-4">
          <SectionHeading
            id="governance-title"
            eyebrow="Governed autonomy"
            title="Agents propose. Policy decides. You approve what matters."
            lead="Models suggest structured actions. A deterministic policy engine checks each one against scope, tenant, environment and risk before anything runs. No prompt can grant an agent new permissions."
          />
          <ul className="mt-8 space-y-4 text-[15px]">
            {[
              [
                "Bound approvals",
                "An approval covers one exact action, its arguments, environment and expiry, and is used once.",
              ],
              [
                "Separate agent roles",
                "Reviewer and security agents have their own permissions and cannot approve their own work.",
              ],
              [
                "Budgets and stops",
                "Token, time, cost and step limits are enforced, and every run can be paused or cancelled.",
              ],
            ].map(([t, b]) => (
              <li key={t} className="border-l border-line-strong pl-4">
                <p className="font-medium text-fg">{t}</p>
                <p className="mt-1 leading-relaxed text-muted">{b}</p>
              </li>
            ))}
          </ul>
          <div className="mt-8">
            <TextLink href="/docs/governance">Read about governance</TextLink>
          </div>
        </div>
        <ApprovalDemo />
      </div>
    </Section>
  );
}

export function EvidenceSection() {
  return (
    <Section labelledBy="evidence-title" divider containerSize="wide" className="overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-24 right-[-200px] -z-10 h-[460px] w-[620px] rounded-full bg-accent/[0.07] blur-[120px]"
      />
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="evidence-title"
          eyebrow="Forensic readiness by design"
          title="When something goes wrong, know what happened and how sure you can be."
          lead="AgentForge is designed to answer an investigator's questions: what happened, when, and who or what did it. System-level telemetry from ForgeSensor is linked to the task, the tool call, the commit, the build and the release, so runtime activity can be traced back to the change that caused it."
        />
        <TextLink href="/product/forensics">Forensic readiness</TextLink>
      </div>
      <div className="mt-12">
        <DeferredForensicsShowcase />
      </div>
      <ul className="mt-10 grid gap-x-10 gap-y-6 border-t border-line pt-8 sm:grid-cols-2 lg:grid-cols-4">
        {[
          [
            "What, when and who",
            "A timeline built from independent sources, each record with its time, its actor and where it came from.",
          ],
          [
            "Integrity and chain of custody",
            "Records are sealed and checked for alteration, and every access, transfer and export is written down.",
          ],
          [
            "Observed, inferred or unknown",
            "Every link says how it was established. Collection status and visibility limits are shown, and gaps are never filled in.",
          ],
          [
            "The investigator decides",
            "AI assistance can summarize and suggest questions. The findings and the conclusions stay with a qualified person.",
          ],
        ].map(([title, body]) => (
          <li key={title}>
            <p className="text-[15px] font-medium text-fg">{title}</p>
            <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{body}</p>
          </li>
        ))}
      </ul>
      <p className="mt-8 max-w-3xl text-[13px] leading-relaxed text-subtle">
        This website does not collect telemetry or forensic evidence. Every process, address, hash
        and record above is synthetic and shows the planned design, not real collection. A fully
        compromised host can falsify or suppress events; signing cannot make a dishonest source
        truthful, and the product will say so in its reports.
      </p>
    </Section>
  );
}

export function SurfacesSection() {
  const cards = [
    {
      icon: Monitor,
      title: "Forge IDE",
      href: "/product/ide",
      body: "A desktop editor built on Code - OSS with the Explorer, Git, debugging and terminal you expect, plus plans, approvals, diffs and evidence in the same window.",
    },
    {
      icon: Puzzle,
      title: "VS Code extension",
      href: "/product/ide",
      body: "Chat, task plans, workspace diff review, approvals and security findings inside the editor you already use. The first editor surface we validate.",
    },
    {
      icon: Layers,
      title: "Forge Web",
      href: "/product/cloud",
      body: "The organization workspace for runs, repositories, design artifacts, backends, deployments, investigations, roles, budgets and audit.",
    },
  ];

  return (
    <Section labelledBy="surfaces-title" divider containerSize="wide">
      <SectionHeading
        id="surfaces-title"
        eyebrow="Every surface, one contract"
        title="Start in the terminal. Continue in the editor. Review on the web."
        lead="The CLI, the editor surfaces and the web workspace share the same API contracts and permissions, so a run started in one place can be inspected, approved and resumed in another."
      />
      <div className="mt-14">
        <DeviceShowcase />
      </div>
      <div className="mt-16 grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="panel flex flex-col overflow-hidden">
          <div className="flex items-start justify-between gap-4 p-6 sm:p-7">
            <div>
              <SquareTerminal aria-hidden="true" className="size-5 text-accent" strokeWidth={1.6} />
              <h3 className="mt-4 text-lg font-medium text-fg">Forge CLI</h3>
              <p className="mt-2 max-w-md text-[14px] leading-relaxed text-muted">
                Interactive and non-interactive runs, plans, reviews, deployments and evidence
                verification, with machine-readable output and proper exit codes.
              </p>
            </div>
            <StatusBadge status="planned" />
          </div>
          <div className="mt-auto px-4 pb-4 sm:px-6 sm:pb-6">
            <CliDemo />
          </div>
        </div>
        <ul className="grid gap-4">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <li key={c.title}>
                <Link
                  href={c.href}
                  className="panel spotlight group flex h-full flex-col p-6 transition-colors hover:border-line-strong sm:p-7"
                >
                  <div className="flex items-center justify-between gap-3">
                    <Icon
                      aria-hidden="true"
                      className="size-5 text-accent transition-transform duration-300 ease-out-expo group-hover:-translate-y-0.5 group-hover:scale-110"
                      strokeWidth={1.6}
                    />
                    <StatusBadge status="planned" />
                  </div>
                  <h3 className="mt-4 flex items-center gap-1.5 text-lg font-medium text-fg">
                    {c.title}
                    <ArrowRight
                      aria-hidden="true"
                      className="size-4 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100"
                    />
                  </h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-muted">{c.body}</p>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </Section>
  );
}

export function BackendsSection() {
  return (
    <Section labelledBy="backends-title" divider containerSize="wide">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-16">
        <div className="order-2 lg:order-1">
          <BackendSwitcher />
        </div>
        <div className="order-1 lg:order-2 lg:pt-4">
          <SectionHeading
            id="backends-title"
            eyebrow="Run anywhere you trust"
            title="Switch backends without losing the project."
            lead="Run on your machine, in a container, on a server you enroll or in a managed cloud sandbox. Each backend reports what it can isolate and observe, and a running task is never moved silently."
          />
          <div className="mt-8">
            <TextLink href="/docs/backends">Backends and isolation</TextLink>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function SecuritySection() {
  return (
    <Section labelledBy="security-title" divider containerSize="wide">
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="security-title"
          eyebrow="DevSecOps and enterprise controls"
          title="Security is part of the workflow, from the first commit."
          lead="Scanning, supply-chain provenance, tenant isolation and audit are designed in from the start rather than added as a later phase."
        />
        <ButtonLink href="/enterprise" variant="secondary">
          Enterprise overview
        </ButtonLink>
      </div>
      <div className="mt-12">
        <PipelineTerminal />
      </div>
      <FeatureGrid
        className="mt-10"
        features={[
          {
            icon: ScanSearch,
            title: "Integrated scanning",
            body: "Dependency, secret, static and container scanners through adapters, with findings that carry source, severity, evidence and remediation.",
            status: "planned",
          },
          {
            icon: PackageCheck,
            title: "Signed supply chain",
            body: "Build once, sign the artifact, attach an SBOM and provenance, and promote the same digest through environments.",
            status: "planned",
          },
          {
            icon: GitBranch,
            title: "Protected Git workflow",
            body: "A GitHub App with repository-scoped, short-lived tokens. Branch protection and required human reviews are never bypassed.",
            status: "planned",
          },
          {
            icon: Users,
            title: "Organizations and roles",
            body: "Tenants, projects, environments and case roles, with SSO, MFA and service identities kept separate from people.",
            status: "planned",
          },
          {
            icon: KeyRound,
            title: "Secrets stay server-side",
            body: "Provider keys and credentials live in a secret manager. Nothing sensitive ships in the IDE, the web bundle or logs.",
            status: "planned",
          },
          {
            icon: FileLock2,
            title: "Protected evidence vault",
            body: "Retention-controlled storage, chain-of-custody records, legal hold and audited exports for authorized investigators.",
            status: "planned",
          },
        ]}
      />
    </Section>
  );
}

export function StatusSection() {
  return (
    <Section labelledBy="status-title" divider containerSize="wide">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
        <div>
          <SectionHeading
            id="status-title"
            eyebrow="Where things stand"
            title="Built in phases, with honest labels."
            lead="Each phase ends with a working vertical slice, real test evidence and an owner review. Today the public site is the only delivered piece. The rest is planned, and this page will not say otherwise until it ships."
          />
          <div className="mt-8 flex flex-wrap gap-4">
            <TextLink href="/changelog">Changelog</TextLink>
            <TextLink href="/status">Status</TextLink>
          </div>
        </div>
        <div>
          <PhaseList limit={7} />
          <p className="mt-4 text-[13px] text-subtle">
            Phases 7 to 14 cover the full lifecycle, investigation, cloud delivery, automations,
            Forge Web, the Forge IDE, enterprise hardening and commercial launch.{" "}
            <Link
              href="/changelog"
              className="text-muted underline underline-offset-2 hover:text-fg"
            >
              See the full roadmap
            </Link>
            .
          </p>
        </div>
      </div>
    </Section>
  );
}

export function PricingPreviewSection() {
  return (
    <Section labelledBy="pricing-title" divider containerSize="wide">
      <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
        <SectionHeading
          id="pricing-title"
          eyebrow="Plans"
          title="From a single engineer to a regulated organization."
          lead="These tiers are working plans. Prices, quotas and trials have not been set, and nothing can be purchased yet."
        />
        <ButtonLink href="/pricing" variant="secondary">
          Compare plans
        </ButtonLink>
      </div>
      <div className="mt-12">
        <PricingCards />
      </div>
    </Section>
  );
}

export function FaqSection() {
  return (
    <Section labelledBy="faq-title" divider containerSize="wide">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-16">
        <div>
          <SectionHeading id="faq-title" eyebrow="Questions" title="Straight answers." />
          <p className="mt-5 flex items-start gap-2 text-sm leading-relaxed text-muted">
            <ScrollText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-subtle" />
            More detail lives in the documentation, including what the platform will not claim.
          </p>
          <div className="mt-6 flex flex-col gap-3">
            <TextLink href="/docs/coverage-limits">Coverage limits</TextLink>
            <TextLink href="/trust">Trust and security</TextLink>
          </div>
        </div>
        <Faq items={faq} />
      </div>
    </Section>
  );
}
