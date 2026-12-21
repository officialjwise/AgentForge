import type { ReactNode } from "react";
import { SignedInGate } from "@/components/workspace/gates";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";

export default function AccountLayout({ children }: { children: ReactNode }) {
  // No Suspense boundary here: the route renders on demand, and a boundary above the page would
  // start streaming before the page can answer 404 for an unknown path.
  return (
    <SignedInGate>
      <WorkspaceShell>{children}</WorkspaceShell>
    </SignedInGate>
  );
}
