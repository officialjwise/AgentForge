import { SecurityEventDetail } from "@/components/screens/security/SecurityEventDetail";

export const metadata = { title: "Security event" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SecurityEventDetail id={decodeURIComponent(id)} />;
}
