import type { Metadata } from "next";
import { LiveOrganizationStart } from "@/components/live/organizations";

export const metadata: Metadata = { title: "Organization" };

/** Live app only. The organization's start page, inside the frame of `layout.live.tsx`. */
export default function Page() {
  return <LiveOrganizationStart />;
}
