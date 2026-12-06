import type { Metadata } from "next";
import { DocsSearch } from "@/components/docs/DocsSearch";
import { Callout } from "@/components/ui/Callout";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { docsSearchIndex } from "@/content/docs";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Documentation",
  description:
    "AgentForge documentation: concepts, the governed lifecycle, evidence, backends, surfaces and coverage limits. Installation guides arrive with real releases.",
  path: "/docs",
});

export default function DocsHome() {
  return (
    <div className="max-w-4xl">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-eyebrow">Documentation</p>
        <StatusBadge status="in-development" label="Concepts only" />
      </div>
      <h1 id="page-title" className="text-headline mt-4 text-fg">
        Learn how AgentForge works.
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
        These pages explain the planned design. Setup guides, API references and SDK examples will
        be published once there is real software to install and call.
      </p>
      <div className="mt-10">
        <DocsSearch index={docsSearchIndex} />
      </div>
      <Callout className="mt-10" title="No install commands yet">
        You will not find install commands or API keys here, because AgentForge has not been
        released. Anything that looks like a command on this site is labeled as illustrative.
      </Callout>
    </div>
  );
}
