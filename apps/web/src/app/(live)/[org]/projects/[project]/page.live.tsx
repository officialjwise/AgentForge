import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LiveProject } from "@/components/live/projects";
import { isProjectSlug } from "@/lib/project-address";

type Params = Promise<{ project: string }>;

export const metadata: Metadata = { title: "Project" };

/**
 * Live app only. An address that no project can have is not found here, before any request; the
 * workspace frame reads the project at this address, and a project the person may not see is
 * answered the same way as one that does not exist.
 */
export default async function Page({ params }: { params: Params }) {
  const { project } = await params;
  if (!isProjectSlug(project)) notFound();
  return <LiveProject />;
}
