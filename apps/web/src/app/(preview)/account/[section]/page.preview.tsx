import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LEGACY_ACCOUNT_LOCATIONS } from "@/preview/settings-nav";
import { AccountRedirect } from "./AccountRedirect";

type Params = Promise<{ section: string }>;

export const metadata: Metadata = { title: "Settings" };

/** The former account pages open the Settings dialog in the organization last used. */
export default async function AccountPage({ params }: { params: Params }) {
  const { section } = await params;
  const location = LEGACY_ACCOUNT_LOCATIONS[section];
  if (!location) notFound();
  return <AccountRedirect location={location} />;
}
