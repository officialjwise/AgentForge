import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { LiveWorkspaceLayout } from "@/components/live/workspace/shell";
import { isOrgSlug } from "@/lib/org-address";

type Params = Promise<{ org: string }>;

/**
 * Live app only (`*.live.tsx` is compiled only in a build without the preview). Every page of an
 * organization shares this frame: the sidebar and the top bar stay while the pages change. An
 * address that no organization can have is not found here, before any request; whether the person
 * belongs to the organization is answered in the browser, the same way for one that does not exist.
 */
export default async function Layout({
  params,
  children,
}: {
  params: Params;
  children: ReactNode;
}) {
  const { org } = await params;
  if (!isOrgSlug(org)) notFound();
  return (
    <Suspense>
      <LiveWorkspaceLayout slug={org}>{children}</LiveWorkspaceLayout>
    </Suspense>
  );
}
