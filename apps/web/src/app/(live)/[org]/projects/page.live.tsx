import type { Metadata } from "next";
import { LiveProjects } from "@/components/live/projects";

export const metadata: Metadata = { title: "Projects" };

/** Live app only. The organization's projects, inside the frame of the organization's layout. */
export default function Page() {
  return <LiveProjects />;
}
