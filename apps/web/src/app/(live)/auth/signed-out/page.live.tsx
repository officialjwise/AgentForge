import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveSignedOut } from "@/components/live/auth";

export const metadata: Metadata = { title: "Signed out" };

/** Live app only (`*.live.tsx` is compiled only in a build without the preview). */
export default function Page() {
  return (
    <Suspense>
      <LiveSignedOut />
    </Suspense>
  );
}
