import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthGate } from "@/components/auth/AuthGate";
import { FLOW_META, FLOWS, LIVE_FLOWS, type FlowId } from "@/components/auth/flows";
import { ADMIN_MODE } from "@/lib/mode";

export function generateStaticParams() {
  return FLOWS.map((flow) => ({ flow }));
}

export const dynamicParams = false;

/** The integrated build has only the pages of a real sign-in; the walkthroughs are preview pages. */
function isFlow(v: string): v is FlowId {
  const flows: readonly string[] = ADMIN_MODE === "fixture-preview" ? FLOWS : LIVE_FLOWS;
  return flows.includes(v);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ flow: string }>;
}): Promise<Metadata> {
  const { flow } = await params;
  return { title: isFlow(flow) ? FLOW_META[flow].title : "Not found" };
}

const single = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ flow: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { flow } = await params;
  if (!isFlow(flow)) notFound();
  const query = await searchParams;
  return <AuthGate flow={flow} returnTo={single(query.return)} error={single(query.error)} />;
}
