import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveSelectOrganization } from "@/components/live/organizations";

export const metadata: Metadata = { title: "Choose an organization" };

/** Live app only (`*.live.tsx` is compiled only in a build without the preview). */
export default function Page() {
  return (
    <Suspense>
      <LiveSelectOrganization />
    </Suspense>
  );
}
