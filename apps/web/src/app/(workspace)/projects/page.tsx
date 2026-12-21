import type { Metadata } from "next";
import Link from "next/link";
import { FolderPlus } from "lucide-react";
import { buttonProps } from "@agentforge/ui/react";
import { ProjectsTable } from "@/components/screens/ProjectsTable";
import { StateGate } from "@/components/screens/StateGate";
import { readPreview, withPreview } from "@/lib/preview";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const preview = readPreview(await searchParams);
  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Projects</h1>
          <p className="page-lede">Every project in this organization that you can see.</p>
        </div>
        <Link
          href={withPreview("/projects/new", preview)}
          {...buttonProps({ variant: "primary" })}
          style={{ color: "var(--af-color-on-accent)" }}
        >
          <FolderPlus size={16} aria-hidden="true" />
          New project
        </Link>
      </div>
      <StateGate preview={preview} path="/projects">
        {(data) => <ProjectsTable projects={data.projects} preview={preview} />}
      </StateGate>
    </div>
  );
}
