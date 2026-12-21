import { Suspense, type ReactNode } from "react";
import { SignedInGate } from "@/components/workspace/gates";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";

export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <SignedInGate>
        <WorkspaceShell>{children}</WorkspaceShell>
      </SignedInGate>
    </Suspense>
  );
}
