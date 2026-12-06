import type { Metadata } from "next";
import { PageHero } from "@/components/page/PageHero";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";
import { site } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Status",
  description:
    "AgentForge service status. No hosted services are operated yet, so there is no health to report.",
  path: "/status",
});

const COMPONENTS = [
  "Website",
  "Identity and accounts",
  "Control plane API",
  "Managed execution backends",
  "Model gateway",
  "Evidence ingestion and vault",
  "Downloads and updates",
];

export default function StatusPage() {
  return (
    <>
      <PageHero
        eyebrow="Status"
        title="No services are operated yet."
        lead="This page will report real, monitored component health and dated incidents. Until AgentForge runs hosted services, there is nothing to measure, so nothing is shown as operational."
      />
      <Container size="default" className="pb-24">
        <div className="panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 className="text-[15px] font-medium text-fg">Components</h2>
            <span className="font-mono text-[12px] text-subtle">as of {site.contentDate}</span>
          </div>
          <ul className="divide-y divide-line">
            {COMPONENTS.map((c) => (
              <li key={c} className="flex items-center justify-between gap-4 px-5 py-4">
                <span className="text-[14.5px] text-fg/90">{c}</span>
                <span className="inline-flex items-center gap-2 font-mono text-[12px] text-subtle">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full border border-line-strong"
                  />
                  Not operated
                </span>
              </li>
            ))}
          </ul>
        </div>
        <Callout className="mt-6" title="Why the website is not shown as operational">
          This site currently runs only as a local preview on a developer machine. It is not a
          hosted service, so reporting uptime for it would be invented.
        </Callout>
      </Container>
    </>
  );
}
