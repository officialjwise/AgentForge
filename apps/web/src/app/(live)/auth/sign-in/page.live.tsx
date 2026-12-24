import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveSignIn } from "@/components/live/auth";

export const metadata: Metadata = { title: "Sign in" };

/** Live app only (`*.live.tsx` is compiled only in a build without the preview). */
export default function Page() {
  return (
    <Suspense>
      <LiveSignIn mode="sign-in" />
    </Suspense>
  );
}
