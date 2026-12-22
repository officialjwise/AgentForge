import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthGate } from "@/components/auth/AuthGate";
import { FLOW_META, FLOWS, type FlowId } from "@/components/auth/flows";

export function generateStaticParams() {
  return FLOWS.map((flow) => ({ flow }));
}

export const dynamicParams = false;

function isFlow(v: string): v is FlowId {
  return (FLOWS as readonly string[]).includes(v);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ flow: string }>;
}): Promise<Metadata> {
  const { flow } = await params;
  return { title: isFlow(flow) ? FLOW_META[flow].title : "Not found" };
}

export default async function Page({ params }: { params: Promise<{ flow: string }> }) {
  const { flow } = await params;
  if (!isFlow(flow)) notFound();
  return <AuthGate flow={flow} />;
}
