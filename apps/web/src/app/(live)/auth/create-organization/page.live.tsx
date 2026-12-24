import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveCreateOrganization } from "@/components/live/organizations";

export const metadata: Metadata = { title: "Create an organization" };

/** Live app only (`*.live.tsx` is compiled only in a build without the preview). */
export default function Page() {
  return (
    <Suspense>
      <LiveCreateOrganization />
    </Suspense>
  );
}
