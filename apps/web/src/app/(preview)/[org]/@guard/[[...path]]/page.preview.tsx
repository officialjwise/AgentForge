import { notFound } from "next/navigation";
import { resolveOrgPath } from "@/preview/routes";

type Params = Promise<{ org: string; path?: string[] }>;

/**
 * Answers 404 for an unknown organization path before the organization gate renders.
 *
 * The server always renders the new-account world, so for a sample organization the gate shows its
 * wait state and never renders the page; the page's own notFound() then never reached the HTML and
 * the response was a 200. This slot sits outside the gate (see the [org] layout), so an unknown path
 * fails the whole render with a 404 whatever the organization. It renders nothing otherwise.
 */
export default async function OrgPathGuard({ params }: { params: Params }) {
  const { org, path } = await params;
  if (!resolveOrgPath(org, path)) notFound();
  return null;
}
