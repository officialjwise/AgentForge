import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { OrgScreen } from "@/components/screens/registry";
import { resolveOrgPath as resolve } from "@/preview/routes";
import { legacyOrgLocation, withSettings } from "@/preview/settings-nav";

type Params = Promise<{ org: string; path?: string[] }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { org, path } = await params;
  const match = resolve(org, path);
  return { title: match ? match.route.title : "Not found" };
}

/** Preview parameters that survive the move from a former settings page into the Settings dialog. */
const KEPT = ["as", "state"] as const;

/**
 * Every organization page of the preview resolves through the route registry; unknown paths are 404.
 * Former settings, people and billing pages open the Settings dialog over Home instead.
 */
export default async function OrgPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { org, path } = await params;
  const match = resolve(org, path);
  if (!match) notFound();
  const location = legacyOrgLocation(match);
  if (location !== null) {
    const search = await searchParams;
    const kept = new URLSearchParams();
    for (const k of KEPT) {
      const v = search[k];
      if (typeof v === "string") kept.set(k, v);
    }
    redirect(withSettings(`/${org}`, kept.toString(), location));
  }
  return (
    <OrgScreen screen={match.route.screen} entryId={match.route.entry} params={match.params} />
  );
}
