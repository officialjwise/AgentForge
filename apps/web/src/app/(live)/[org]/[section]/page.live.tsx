import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LivePlannedSection } from "@/components/live/planned";
import { plannedSection } from "@/lib/planned-sections";

type Params = Promise<{ org: string; section: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { section } = await params;
  return { title: plannedSection(section)?.title ?? "Not found" };
}

/**
 * Live app only. A workspace page that no service provides yet (`src/lib/planned-sections.ts`)
 * says so here, inside the organization's frame; any other address at this depth is not found.
 * `/{org}/projects` and `/{org}/activity` have their own routes, which take precedence.
 */
export default async function Page({ params }: { params: Params }) {
  const { org, section } = await params;
  const planned = plannedSection(section);
  if (!planned) notFound();
  return <LivePlannedSection section={planned} orgSlug={org} />;
}
