import type { Metadata } from "next";
import { LiveNewProject } from "@/components/live/projects";

export const metadata: Metadata = { title: "New project" };

/** Live app only. A new project; `new` is an address no project can have. */
export default function Page() {
  return <LiveNewProject />;
}
