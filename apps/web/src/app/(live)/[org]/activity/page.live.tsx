import type { Metadata } from "next";
import { LiveActivity } from "@/components/live/activity";

export const metadata: Metadata = { title: "Recent activity" };

/** Live app only. The organization's audit trail, inside the frame of the organization's layout. */
export default function Page() {
  return <LiveActivity />;
}
