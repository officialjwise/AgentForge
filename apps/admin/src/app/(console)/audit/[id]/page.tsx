import { AuditDetail } from "@/screens";

export const metadata = { title: "Audit record" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AuditDetail id={decodeURIComponent(id)} />;
}
