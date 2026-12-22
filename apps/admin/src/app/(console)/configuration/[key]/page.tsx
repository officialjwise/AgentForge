import { ConfigDetail } from "@/screens";

export const metadata = { title: "Configuration key" };

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <ConfigDetail configKey={decodeURIComponent(key)} />;
}
