import type { Metadata } from "next";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { UnavailablePanel } from "@/components/page/UnavailablePanel";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Support",
  description:
    "AgentForge support and help. Customer support opens with the first release; documentation is available now.",
  path: "/support",
});

export default function SupportPage() {
  return (
    <>
      <PageHero
        eyebrow="Support and help"
        status="planned"
        statusLabel="Opens with first release"
        title="Help when you need it."
        lead="There is no released product to support yet. Until then, the documentation explains the concepts, and this page describes what support will include."
      />
      <Container
        size="wide"
        className="grid gap-12 pb-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
      >
        <UnavailablePanel
          title="Support requests are not open"
          links={[
            { href: "/docs", label: "Read the docs" },
            { href: "/status", label: "Service status" },
          ]}
        >
          <p>
            No ticket system is connected to this site, and nothing here submits a request. We will
            not pretend a message was received when it was not.
          </p>
        </UnavailablePanel>
        <div>
          <h2 className="text-xl text-fg">Planned support</h2>
          <div className="mt-6">
            <DefinitionList
              items={[
                {
                  term: "Self-service help",
                  detail:
                    "Versioned quickstarts, setup guides for the IDE, CLI and extension, troubleshooting and release notes.",
                },
                {
                  term: "Customer portal",
                  detail:
                    "Account, organization, seats, subscription, invoices, usage and limits, connected environments and support history.",
                },
                {
                  term: "Commitments",
                  detail:
                    "Support hours and response targets will be published only after they are reviewed and staffed.",
                },
              ]}
            />
          </div>
        </div>
      </Container>
    </>
  );
}
