import type { Metadata } from "next";
import { NewProjectForm } from "@/components/screens/NewProjectForm";
import { StateGate } from "@/components/screens/StateGate";
import { readPreview } from "@/lib/preview";

export const metadata: Metadata = { title: "New project" };

export default async function NewProjectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const preview = readPreview(await searchParams);
  return (
    <div className="stack" style={{ maxWidth: "44rem" }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">New project</h1>
          <p className="page-lede">Give it a name and an identifier. You can add a repository next.</p>
        </div>
      </div>
      <StateGate preview={preview} path="/projects/new">
        {(data) => <NewProjectForm existingSlugs={data.projects.map((p) => p.slug)} preview={preview} />}
      </StateGate>
    </div>
  );
}
