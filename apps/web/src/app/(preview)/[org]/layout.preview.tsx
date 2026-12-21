import { Suspense, type ReactNode } from "react";
import { OrgGate } from "@/components/workspace/gates";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";

export default function OrgLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <OrgGate>
        <WorkspaceShell>{children}</WorkspaceShell>
      </OrgGate>
    </Suspense>
  );
}
