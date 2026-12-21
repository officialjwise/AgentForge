import { Suspense, type ReactNode } from "react";
import { Shell } from "@/components/shell/Shell";
import { loadWorkspace } from "@/data";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  // The shell needs only the names; the data path decides where they come from.
  const result = loadWorkspace("populated");
  const names =
    result.status === "ready"
      ? { organizationName: result.data.organization.name, userName: result.data.user.name }
      : { organizationName: "Organization", userName: "Account" };
  return (
    <Suspense fallback={null}>
      <Shell {...names}>{children}</Shell>
    </Suspense>
  );
}
