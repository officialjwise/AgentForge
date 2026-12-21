import { IncidentDetail } from "@/components/screens/infra/InfrastructureScreens";

export const metadata = { title: "Incident" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <IncidentDetail id={decodeURIComponent(id)} />;
}
