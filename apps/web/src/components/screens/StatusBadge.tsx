import { Badge, type BadgeTone } from "@agentforge/ui/react";
import type { ProjectStatus } from "@/fixtures/workspace";

const map: Record<ProjectStatus, { tone: BadgeTone; label: string }> = {
  active: { tone: "success", label: "Active" },
  "needs-attention": { tone: "warning", label: "Needs attention" },
  archived: { tone: "neutral", label: "Archived" },
};

export function StatusBadge({ status }: { status: ProjectStatus }) {
  const { tone, label } = map[status];
  return <Badge tone={tone}>{label}</Badge>;
}
