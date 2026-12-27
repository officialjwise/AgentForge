import { CloudOff, Lock } from "lucide-react";
import { EmptyState } from "@agentforge/ui/react";
import type { Panel } from "@/domain/panels";

function Page({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="stack">
      <header className="page-header">
        <div className="page-heading">
          <div className="page-title-row">
            <h1 className="page-title">{title}</h1>
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}

/** A page without its data. It says why and shows no figure, no list and no control. */
export function NotConnected({ panel }: { panel: Panel }) {
  const built = panel.serviceState === "not_connected";
  return (
    <Page title={panel.label}>
      <EmptyState
        icon={<CloudOff size={20} />}
        title={built ? "Not connected yet" : "Not available yet"}
      >
        {built
          ? "The service for this page exists, but the console does not read it yet. Until it does, nothing is shown here, and nothing can be changed here."
          : "The service for this page has not been built yet. There is nothing to show and nothing to change."}
      </EmptyState>
    </Page>
  );
}

/** For a person whose roles do not list the page. The server decides every request in any case. */
export function NotInYourRoles({ panel, none }: { panel: Panel; none: boolean }) {
  return (
    <Page title={panel.label}>
      <EmptyState
        icon={<Lock size={20} />}
        title={none ? "You have no staff role" : "Your roles do not include this page"}
      >
        {none
          ? "You are signed in, but no role is active on your account. A Super Administrator can propose one, and somebody else approves it."
          : "Another administrator can propose a role for you, and somebody else approves it."}
      </EmptyState>
    </Page>
  );
}
