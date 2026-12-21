import type { Metadata } from "next";
import { SettingsScreen } from "@/components/screens/SettingsScreen";
import { readPreview } from "@/lib/preview";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const preview = readPreview(await searchParams);
  return (
    <div className="stack" style={{ maxWidth: "64rem" }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-lede">
            Each setting shows its current value, where that value comes from, and who can change it.
          </p>
        </div>
      </div>
      <SettingsScreen preview={preview} />
    </div>
  );
}
