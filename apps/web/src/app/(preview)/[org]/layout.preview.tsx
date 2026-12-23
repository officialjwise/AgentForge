import type { ReactNode } from "react";
import { OrgGate } from "@/components/workspace/gates";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";
import "./plugins.css";

export default function OrgLayout({ children, guard }: { children: ReactNode; guard: ReactNode }) {
  // No Suspense boundary here: the route renders on demand, and a boundary above the page would
  // start streaming before the page can answer 404 for an unknown path.
  // `guard` (the @guard slot) answers 404 for an unknown path. It renders outside the gate because the
  // gate waits, and so renders no page, for an organization the server does not know.
  return (
    <>
      {guard}
      <OrgGate>
        <WorkspaceShell>{children}</WorkspaceShell>
      </OrgGate>
    </>
  );
}
