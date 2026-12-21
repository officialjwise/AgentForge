import { ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, EmptyState, Panel, PanelBody, PanelHeader, buttonProps } from "@agentforge/ui/react";
import { readPreview, withPreview } from "@/lib/preview";

export const metadata: Metadata = { title: "Organization policy" };

/**
 * A permission-denial view. The role comes from the fixture preview controls, so this screen shows
 * what a denial looks like. In the product the server decides and returns 403; the client never
 * hides data by role alone (design: enforce permission checks on every request).
 */
export default async function PolicyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const preview = readPreview(await searchParams);

  if (preview.role === "member") {
    return (
      <div className="stack" style={{ maxWidth: "44rem" }}>
        <EmptyState
          icon={<ShieldAlert size={22} />}
          headingLevel={1}
          title="You don't have access to organization policy"
          actions={
            <>
              <Link href={withPreview("/settings", preview)} {...buttonProps({ variant: "secondary" })}>
                Back to settings
              </Link>
              <Link href={withPreview("/", preview)} {...buttonProps({ variant: "ghost" })}>
                Go to home
              </Link>
            </>
          }
        >
          This page is for organization admins and owners. Your role is <strong>member</strong>. If you
          need something changed, ask an admin of Northwind Labs.
        </EmptyState>
        <Alert tone="info" title="What the server returns">
          <span className="af-mono">403 forbidden</span>, with a stable error code and a correlation
          ID. This preview shows the screen only; it is not a test of server authorization.
        </Alert>
      </div>
    );
  }

  return (
    <div className="stack" style={{ maxWidth: "52rem" }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Organization policy</h1>
          <p className="page-lede">Limits that apply to everyone in Northwind Labs.</p>
        </div>
        <Badge tone="info">{preview.role}</Badge>
      </div>
      <Panel aria-labelledby="pol-heading">
        <PanelHeader id="pol-heading" title="Enforced limits" description="Read-only in this preview." />
        <PanelBody>
          <dl className="tabular" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: "0.75rem 2rem", margin: 0 }}>
            <dt>Rows per page, maximum</dt>
            <dd style={{ margin: 0 }}>25 rows</dd>
            <dt>Invitation validity, maximum</dt>
            <dd style={{ margin: 0 }}>14 days (platform limit)</dd>
            <dt>Idle sign-out</dt>
            <dd style={{ margin: 0 }}>60 minutes (platform, locked)</dd>
          </dl>
        </PanelBody>
      </Panel>
    </div>
  );
}
