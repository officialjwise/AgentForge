import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EmptyState } from "@agentforge/ui/react";

export const metadata: Metadata = { title: "Workspace" };

/**
 * In a preview build (development, or AF_WEB_FIXTURE_PREVIEW=1) the root opens the sample
 * organization. In every other build there is no fixture and no backend yet, so the root says so
 * plainly instead of showing anything that could pass for live data.
 */
export default function RootPage() {
  if (process.env.AF_WEB_FIXTURE_PREVIEW === "1") redirect("/my-org");
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto grid min-h-dvh max-w-xl place-items-center p-6 outline-none"
    >
      <EmptyState headingLevel={1} title="AgentForge workspace">
        Sign-in is not connected in this build. The workspace opens once the identity service and
        the backend-for-frontend are integrated (Phase 3D-4).
      </EmptyState>
    </main>
  );
}
