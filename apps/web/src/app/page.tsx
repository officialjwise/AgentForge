import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LiveHome } from "@/components/live/auth";

export const metadata: Metadata = { title: "Workspace" };

/**
 * In a preview build (development, or AF_WEB_FIXTURE_PREVIEW=1) the root opens the sample
 * organization. In the live app it reads the session through the /api proxy: signed out, it opens
 * the sign-in page; signed in, it says who is signed in and offers signing out. No organization or
 * other data is shown until those screens are connected.
 */
export default function RootPage() {
  if (process.env.AF_WEB_FIXTURE_PREVIEW === "1") redirect("/my-org");
  return <LiveHome />;
}
