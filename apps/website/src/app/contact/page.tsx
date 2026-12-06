import type { Metadata } from "next";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { UnavailablePanel } from "@/components/page/UnavailablePanel";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Contact",
  description:
    "How to contact the AgentForge team. Public contact and sales channels are not open yet.",
  path: "/contact",
});

export default function ContactPage() {
  return (
    <>
      <PageHero
        eyebrow="Contact and sales"
        status="planned"
        statusLabel="Not open yet"
        title="Talk to the team behind AgentForge."
        lead="AgentForge is built by J-Wise Tech Solutions. Public contact, sales and partnership channels will open when the platform is ready for pilot conversations."
      />
      <Container
        size="wide"
        className="grid gap-12 pb-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
      >
        <UnavailablePanel
          title="There is no contact form yet"
          links={[
            { href: "/changelog", label: "Follow the changelog" },
            { href: "/enterprise", label: "Enterprise overview" },
          ]}
        >
          <p>
            We have not published a contact address or form, so nothing on this site collects your
            name, email or message. When a channel opens, it will be announced on the changelog with
            a clear privacy notice.
          </p>
        </UnavailablePanel>
        <div>
          <h2 className="text-xl text-fg">What to expect</h2>
          <div className="mt-6">
            <DefinitionList
              items={[
                {
                  term: "Sales and pilots",
                  status: "planned",
                  detail:
                    "Conversations about private pilots for teams and enterprises, after the platform reaches its hardening phase.",
                },
                {
                  term: "Security reports",
                  status: "planned",
                  detail:
                    "A coordinated disclosure channel will be published on the trust page before any public release.",
                },
                {
                  term: "Support",
                  status: "planned",
                  detail:
                    "Customer support opens with the first release. See the support page for what will be covered.",
                },
              ]}
            />
          </div>
        </div>
      </Container>
    </>
  );
}
