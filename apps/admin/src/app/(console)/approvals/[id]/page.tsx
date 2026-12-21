import { ApprovalDetail } from "@/components/screens/approvals/ApprovalDetail";

export const metadata = { title: "Approval" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ApprovalDetail id={decodeURIComponent(id)} />;
}
