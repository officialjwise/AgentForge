import type { Metadata } from "next";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { UnavailablePanel } from "@/components/page/UnavailablePanel";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Early access",
  description:
    "AgentForge early access is not open yet. Registration will be announced on the changelog.",
  path: "/early-access",
});

export default function EarlyAccessPage() {
  return (
    <>
      <PageHero
        eyebrow="Early access"
        status="planned"
        statusLabel="Registration not open"
        title="Early access opens with a real product."
        lead="We will invite early users once there is something real to use: a working CLI alpha and a governed coding agent on authorized repositories. Until then, there is no waitlist to join."
      />
      <Container
        size="wide"
        className="grid gap-12 pb-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
      >
        <UnavailablePanel
          title="No registration form, on purpose"
          links={[
            { href: "/changelog", label: "Follow the changelog" },
            { href: "/product", label: "Explore the platform" },
          ]}
        >
          <p>
            Collecting email addresses before there is a product, a privacy policy in effect and a
            way to honor deletion requests would not be fair to you. Registration will open together
            with those.
          </p>
        </UnavailablePanel>
        <div>
          <h2 className="text-xl text-fg">How early access will work</h2>
          <div className="mt-6">
            <DefinitionList
              items={[
                {
                  term: "Who",
                  detail: "Individual engineers first, then small teams, then enterprise pilots.",
                },
                {
                  term: "What",
                  detail:
                    "The CLI alpha and VS Code extension on synthetic or explicitly authorized repositories.",
                },
                {
                  term: "Data",
                  detail:
                    "Synthetic data by default. Customer code only with explicit consent and an agreed retention policy.",
                },
              ]}
            />
          </div>
        </div>
      </Container>
    </>
  );
}
