import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveAccessDenied } from "@/components/live/auth";

export const metadata: Metadata = { title: "Access denied" };

/** Live app only (`*.live.tsx` is compiled only in a build without the preview). */
export default function Page() {
  return (
    <Suspense>
      <LiveAccessDenied />
    </Suspense>
  );
}
