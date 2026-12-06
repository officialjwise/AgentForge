import type { Metadata } from "next";
import {
  Bug,
  Cloud,
  FileSearch,
  FlaskConical,
  GitPullRequest,
  Lightbulb,
  Network,
  PenTool,
  Rocket,
  ScanSearch,
  ShieldCheck,
  Siren,
  Workflow,
  Plug,
} from "lucide-react";
import { ForgeIdeDemo } from "@/components/demos/forge-ide/ForgeIdeDemo";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Forge IDE and VS Code extension",
  description:
    "Forge IDE is a planned desktop editor based on Code - OSS with AgentForge built in. The VS Code extension brings the same workflows to your existing editor.",
  path: "/product/ide",
});

const QUICK_ACTIONS = [
  { icon: Lightbulb, label: "Build software from an idea" },
  { icon: FileSearch, label: "Review a codebase" },
  { icon: Workflow, label: "Import or modernize a project" },
  { icon: Network, label: "Design a system" },
  { icon: PenTool, label: "Design UI, UX and wireframes" },
  { icon: Bug, label: "Fix an issue and open a PR" },
  { icon: FlaskConical, label: "Generate tests" },
  { icon: ShieldCheck, label: "Run a security audit" },
  { icon: Rocket, label: "Deploy an application" },
  { icon: Siren, label: "Investigate an incident" },
  { icon: ScanSearch, label: "Verify evidence" },
  { icon: Plug, label: "Connect a backend or MCP tool" },
  { icon: GitPullRequest, label: "Create an automation" },
  { icon: Cloud, label: "Switch execution backend" },
];

export default function IdePage() {
  return (
    <>
      <PageHero
        eyebrow="Forge IDE and VS Code extension"
        status="planned"
        title="A familiar editor, with the whole lifecycle inside it."
        lead="Forge IDE is a desktop editor built on Code - OSS, with the Explorer, search, Git, debugging, terminal, extensions, themes and keyboard shortcuts you expect, plus plans, approvals, diffs and evidence."
      />

      <section aria-label="Forge IDE illustrative demo" className="pb-20 sm:pb-28">
        <Container size="wide">
          <ForgeIdeDemo />
        </Container>
      </section>

      <SplitSection
        id="welcome-title"
        eyebrow="Welcome experience"
        title="Start from what you are trying to do."
        lead="Each welcome action opens a prefilled workflow with the right plan, permissions and gates. None of them is a demo button."
      >
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {QUICK_ACTIONS.map(({ icon: Icon, label }) => (
            <li
              key={label}
              className="flex items-center gap-3 rounded-xl border border-line bg-surface-1/50 px-4 py-3 text-[14.5px] text-fg/90"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" strokeWidth={1.7} />
              {label}
            </li>
          ))}
        </ul>
      </SplitSection>

      <SplitSection
        id="sequence-title"
        eyebrow="Sequencing"
        title="Extension first, then the desktop editor."
        lead="The developer experience is validated in a VS Code extension before we take on the cost of maintaining an editor fork."
      >
        <DefinitionList
          items={[
            {
              term: "VS Code extension",
              status: "planned",
              detail:
                "Chat, task plans, workspace diff review, diagnostics, tests, approvals, security findings, deployment and evidence views in the editor you already use.",
            },
            {
              term: "Forge IDE desktop",
              status: "planned",
              detail:
                "A professionally branded Code - OSS build with secure webviews, artifact previews, a browser panel and integrated agent surfaces. It never reuses Microsoft or third-party branding.",
            },
            {
              term: "Extensions",
              detail:
                "An approved private registry or a compatible marketplace such as Open VSX, subject to its terms. No unauthorized marketplace access.",
            },
            {
              term: "Releases",
              detail:
                "Pinned upstream, a maintained patch queue, signed installers, SBOMs and release tests for each declared platform. Unsupported platforms are labeled as such.",
            },
            {
              term: "Licensing",
              detail:
                "MIT notices and third-party licenses from Code - OSS are preserved. Our proprietary notice does not override upstream license terms.",
            },
          ]}
        />
      </SplitSection>

      <CtaBand />
    </>
  );
}
