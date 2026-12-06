import type { Metadata } from "next";
import { PageHero } from "@/components/page/PageHero";
import { UnavailablePanel } from "@/components/page/UnavailablePanel";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Sign in",
  description:
    "AgentForge accounts are not available yet. Sign-in will use a shared identity across the website, IDE, CLI and cloud.",
  path: "/signin",
});

export default function SignInPage() {
  return (
    <>
      <PageHero
        eyebrow="Sign in"
        status="planned"
        statusLabel="Accounts not available"
        title="Accounts are not open yet."
        lead="When they are, one identity will work across the website, the customer portal, Forge IDE, the CLI and Forge Web, with browser-based sign-in for the desktop apps."
      />
      <Container size="default" className="pb-24">
        <UnavailablePanel
          title="There is nothing to sign in to"
          links={[
            { href: "/early-access", label: "About early access" },
            { href: "/", label: "Back to home" },
          ]}
        >
          <p>
            This page has no sign-in form, so it cannot collect a password. If you ever see an
            AgentForge sign-in page before accounts are announced on the changelog, treat it as
            suspicious.
          </p>
        </UnavailablePanel>
      </Container>
    </>
  );
}
