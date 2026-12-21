import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrgScreen } from "@/components/screens/registry";
import { matchOrgRoute, RESERVED_SLUGS } from "@/preview/routes";

type Params = Promise<{ org: string; path?: string[] }>;

function resolve(org: string, path: string[] | undefined) {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(org) || (RESERVED_SLUGS as readonly string[]).includes(org)) return null;
  return matchOrgRoute(path ?? []);
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { org, path } = await params;
  const match = resolve(org, path);
  return { title: match ? match.route.title : "Not found" };
}

/** Every organization page of the preview resolves through the route registry; unknown paths are 404. */
export default async function OrgPage({ params }: { params: Params }) {
  const { org, path } = await params;
  const match = resolve(org, path);
  if (!match) notFound();
  return <OrgScreen screen={match.route.screen} entryId={match.route.entry} params={match.params} />;
}
