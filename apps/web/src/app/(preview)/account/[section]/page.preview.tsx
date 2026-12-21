import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccountScreen } from "@/components/screens/account";
import { ACCOUNT_SECTIONS, type AccountSection } from "@/preview/routes";

type Params = Promise<{ section: string }>;
const TITLES: Record<AccountSection, string> = { profile: "Profile", preferences: "Preferences", sessions: "Sessions", organizations: "Organizations" };

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { section } = await params;
  return { title: (ACCOUNT_SECTIONS as readonly string[]).includes(section) ? TITLES[section as AccountSection] : "Not found" };
}

export default async function AccountPage({ params }: { params: Params }) {
  const { section } = await params;
  if (!(ACCOUNT_SECTIONS as readonly string[]).includes(section)) notFound();
  return <AccountScreen section={section as AccountSection} />;
}
