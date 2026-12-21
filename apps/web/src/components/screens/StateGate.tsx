import Link from "next/link";
import type { ReactNode } from "react";
import { Alert, Panel, PanelBody, Skeleton, buttonProps } from "@agentforge/ui/react";
import { loadWorkspace, type WorkspaceSnapshot } from "@/data";
import { withPreview, type PreviewParams } from "@/lib/preview";

/**
 * Renders the loading and error states of a fixture screen and hands the data to `children` when it
 * is ready. The loading and error states are driven by the preview controls (`?state=`), because a
 * synchronous fixture never loads or fails by itself. With the live data path (3D-4) the same two
 * states come from the real request.
 */
export function StateGate({
  preview,
  path,
  loadingHeading,
  children,
}: {
  preview: PreviewParams;
  path: string;
  /** For a screen whose own heading depends on loaded data: shown as the h1 while loading so the page keeps one. */
  loadingHeading?: string;
  children: (data: WorkspaceSnapshot) => ReactNode;
}) {
  const result = loadWorkspace(preview.state);

  if (result.status === "loading") {
    return (
      <div aria-busy="true" aria-live="polite" className="stack">
        {loadingHeading ? <h1 className="page-title">{loadingHeading}</h1> : null}
        <span className="af-sr-only">Loading</span>
        <Panel>
          <PanelBody>
            <div className="stack" style={{ gap: "1rem" }}>
              <Skeleton width="30%" height="1.25rem" />
              <Skeleton width="100%" height="3rem" />
              <Skeleton width="100%" height="3rem" />
              <Skeleton width="85%" height="3rem" />
            </div>
          </PanelBody>
        </Panel>
      </div>
    );
  }

  if (result.status === "error") {
    return (
      <Alert
        tone="danger"
        title="Could not load this view"
        actions={
          <Link
            href={withPreview(path, { ...preview, state: "populated" })}
            {...buttonProps({ variant: "secondary", size: "sm" })}
          >
            Try again
          </Link>
        }
      >
        {result.message}
      </Alert>
    );
  }

  return <>{children(result.data)}</>;
}
