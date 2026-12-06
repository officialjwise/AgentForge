import type { Metadata } from "next";
import { DownloadSelector } from "@/components/download/DownloadSelector";
import { DefinitionList } from "@/components/page/DefinitionList";
import { PageHero } from "@/components/page/PageHero";
import { SplitSection } from "@/components/page/SplitSection";
import { CtaBand } from "@/components/sections/CtaBand";
import { Container } from "@/components/ui/Container";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Download",
  description:
    "Planned AgentForge downloads for macOS, Windows and Linux. No builds are available yet; each platform is listed with its real status.",
  path: "/download",
});

export default function DownloadPage() {
  return (
    <>
      <PageHero
        eyebrow="Download"
        status="planned"
        statusLabel="No builds yet"
        title="Signed builds, when they are real."
        lead="Forge IDE, the Forge CLI and the VS Code extension will be published as signed, reproducible releases. Until then, every platform below is marked unavailable and there is nothing to install."
      />

      <section aria-label="Download selection" className="pb-20 sm:pb-28">
        <Container size="wide">
          <DownloadSelector />
        </Container>
      </section>

      <SplitSection
        id="verify-title"
        eyebrow="What every release will include"
        title="Verify before you install."
        lead="A platform is listed as available only after a signed build passes clean install, update and uninstall tests on it."
      >
        <DefinitionList
          items={[
            {
              term: "Signatures",
              detail:
                "Code signing on every platform, and notarization on macOS. Signing keys never live in source or client apps.",
            },
            {
              term: "Checksums",
              detail:
                "Published SHA-256 checksums for every artifact, alongside the release notes.",
            },
            {
              term: "SBOM and notices",
              detail:
                "A software bill of materials and third-party license notices with each release.",
            },
            {
              term: "Secure updates",
              detail:
                "Signed update manifests, staged channels, rollback and revocation procedures.",
            },
            {
              term: "Compatibility",
              detail:
                "Version, OS and architecture compatibility stated per release. Unsupported targets are labeled, not hidden.",
            },
          ]}
        />
      </SplitSection>

      <CtaBand />
    </>
  );
}
