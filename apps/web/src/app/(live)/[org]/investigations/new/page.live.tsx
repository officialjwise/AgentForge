import type { Metadata } from "next";
import { LiveNewCase } from "@/components/live/new-case";

export const metadata: Metadata = { title: "New case" };

/** Live app only. A new case; `new` is an address no case can have. */
export default function Page() {
  return <LiveNewCase />;
}
