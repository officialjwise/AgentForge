import type { Metadata } from "next";
import { LiveCases } from "@/components/live/cases";

export const metadata: Metadata = { title: "Investigations" };

/** Live app only. The organization's cases, inside the frame of the organization's layout. */
export default function Page() {
  return <LiveCases />;
}
