import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isCaseId } from "@/api/cases";
import { LiveCase } from "@/components/live/cases";

type Params = Promise<{ investigation: string }>;

/** The case's own title is not put here: a title belongs to those who may read the case. */
export const metadata: Metadata = { title: "Case" };

/**
 * Live app only. An address that no case can have is not found, and nothing about a case is asked
 * for it. The organization's frame draws this page only for somebody who is signed in, so "not
 * found" appears in the browser; the server has answered 200 by then.
 */
export default async function Page({ params }: { params: Params }) {
  const { investigation } = await params;
  if (!isCaseId(investigation)) notFound();
  return <LiveCase key={investigation} caseId={investigation} />;
}
