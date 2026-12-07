import type { Metadata } from "next";
import { CtaBand } from "@/components/sections/CtaBand";
import { FilmSection } from "@/components/sections/FilmSection";
import { Hero } from "@/components/sections/Hero";
import {
  AgentsSection,
  BackendsSection,
  DesignSection,
  DifferenceSection,
  EvidenceSection,
  FaqSection,
  GovernanceSection,
  LifecycleSection,
  PricingPreviewSection,
  SecuritySection,
  StatusSection,
  SurfacesSection,
} from "@/components/sections/HomeSections";
import {
  BuildSection,
  DeliverySection,
  IntegrationsSection,
  WorkspaceSection,
} from "@/components/sections/PlatformSections";
import { pageMetadata } from "@/lib/metadata";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  ...pageMetadata({ title: "AgentForge", description: site.description, path: "/" }),
  title: { absolute: `AgentForge: ${site.tagline}` },
};

export default function HomePage() {
  return (
    <>
      <Hero />
      <FilmSection />
      <DifferenceSection />
      <LifecycleSection />
      <WorkspaceSection />
      <AgentsSection />
      <DesignSection />
      <BuildSection />
      <IntegrationsSection />
      <GovernanceSection />
      <DeliverySection />
      <EvidenceSection />
      <SurfacesSection />
      <BackendsSection />
      <SecuritySection />
      <StatusSection />
      <PricingPreviewSection />
      <FaqSection />
      <CtaBand />
    </>
  );
}
