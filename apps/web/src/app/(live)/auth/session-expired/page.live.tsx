import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveSessionExpired } from "@/components/live/auth";

export const metadata: Metadata = { title: "Session expired" };

/** Live app only (`*.live.tsx` is compiled only in a build without the preview). */
export default function Page() {
  return (
    <Suspense>
      <LiveSessionExpired />
    </Suspense>
  );
}
