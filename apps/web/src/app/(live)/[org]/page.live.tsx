import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LiveOrganizationHome } from "@/components/live/organizations";
import { isOrgSlug } from "@/lib/org-address";

type Params = Promise<{ org: string }>;

export const metadata: Metadata = { title: "Organization" };

/**
 * Live app only (`*.live.tsx` is compiled only in a build without the preview). An address that no
 * organization can have is not found here, before any request; whether the person belongs to the
 * organization is answered in the browser, the same way for one that does not exist.
 */
export default async function Page({ params }: { params: Params }) {
  const { org } = await params;
  if (!isOrgSlug(org)) notFound();
  return (
    <Suspense>
      <LiveOrganizationHome slug={org} />
    </Suspense>
  );
}
