import type { Metadata } from "next";
import { CliDemo } from "@/components/demos/CliDemo";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Forge CLI",
  description:
    "The planned Forge CLI runs interactive and non-interactive tasks, plans, reviews, deployments and evidence verification with machine-readable output.",
  path: "/product/cli",
});

const EXIT_CODES = [
  ["0", "Completed and verified"],
  ["1", "Failed: a step or check failed"],
  ["2", "Usage or validation error"],
  ["3", "Awaiting approval: the run is paused"],
  ["4", "Denied by policy"],
  ["5", "Budget exhausted"],
  ["130", "Cancelled by the user"],
];

export default function CliPage() {
  return (
    <>
      <PageHero
        eyebrow="Forge CLI"
        status="planned"
        title="The whole platform, scriptable."
        lead="Plan, run, review, deploy and verify from the terminal or from CI. Human-readable by default, JSON when you ask for it, with exit codes you can build automation on."
      />

      <section aria-label="Forge CLI illustrative demo" className="pb-20 sm:pb-28">
        <Container size="default">
          <CliDemo />
          <p className="mt-4 text-center text-[13px] text-subtle">
            Command names and output are illustrative. The CLI does not exist yet and there is
            nothing to install.
          </p>
        </Container>
      </section>

      <SplitSection
        id="capabilities-title"
        eyebrow="Capabilities"
        title="Built for people and for pipelines."
      >
        <DefinitionList
          items={[
            {
              term: "Interactive runs",
              detail:
                "Plans, live progress, diffs and approval prompts in the terminal, with pause, resume and cancel.",
            },
            {
              term: "Non-interactive runs",
              detail:
                "Run from CI or scripts with explicit approval policies; a run that needs a human pauses instead of guessing.",
            },
            {
              term: "Structured output",
              detail:
                "Stable JSON output with typed error codes. Error messages are for people; codes are the contract.",
            },
            {
              term: "Evidence verification",
              detail:
                "Verify signatures, hash chains and custody records offline, without any model involved.",
            },
            {
              term: "Same permissions everywhere",
              detail:
                "The CLI uses the same API contracts and authorization as the IDE, the extension and Forge Web.",
            },
          ]}
        />
      </SplitSection>

      <SplitSection
        id="exit-title"
        eyebrow="Exit codes"
        title="Status you can trust in automation."
        lead="Proposed exit codes. They will be finalized in the CLI contract before the alpha."
      >
        <div className="overflow-hidden rounded-xl border border-line">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Proposed Forge CLI exit codes</caption>
            <thead className="bg-surface-1 text-fg">
              <tr>
                <th scope="col" className="w-24 px-4 py-3 font-medium">
                  Code
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Meaning
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {EXIT_CODES.map(([code, meaning]) => (
                <tr key={code}>
                  <td className="px-4 py-3 font-mono text-fg">{code}</td>
                  <td className="px-4 py-3 text-muted">{meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Callout className="mt-6" tone="accent" title="A green exit code is not full coverage">
          The CLI reports which tests ran, which were skipped and which were unavailable, so a
          successful exit is never mistaken for complete verification.
        </Callout>
      </SplitSection>

      <CtaBand />
    </>
  );
}
