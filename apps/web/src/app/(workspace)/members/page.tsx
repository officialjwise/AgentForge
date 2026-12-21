import { UserPlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { buttonProps } from "@agentforge/ui/react";
import { MembersScreen } from "@/components/screens/MembersScreen";
import { StateGate } from "@/components/screens/StateGate";
import { readPreview, withPreview } from "@/lib/preview";

export const metadata: Metadata = { title: "Members" };

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const preview = readPreview(await searchParams);
  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Members</h1>
          <p className="page-lede">Who belongs to this organization, and what they can do.</p>
        </div>
        {preview.role !== "member" ? (
          <Link
            href={withPreview("/members#invite", preview)}
            {...buttonProps({ variant: "primary" })}
            style={{ color: "var(--af-color-on-accent)" }}
          >
            <UserPlus size={16} aria-hidden="true" />
            Invite member
          </Link>
        ) : null}
      </div>
      <StateGate preview={preview} path="/members">
        {(data) => (
          <MembersScreen
            members={data.members}
            invitations={data.invitations}
            role={preview.role}
            now={data.now}
          />
        )}
      </StateGate>
    </div>
  );
}
