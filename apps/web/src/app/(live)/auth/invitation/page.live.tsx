import type { Metadata } from "next";
import { LiveInvitation } from "@/components/live/invitation";

export const metadata: Metadata = { title: "Invitation" };

/**
 * Live app only (`*.live.tsx` is compiled only in a build without the preview). The token is in the
 * address's fragment, which never reaches the server; the page reads it in the browser.
 */
export default function Page() {
  return <LiveInvitation />;
}
