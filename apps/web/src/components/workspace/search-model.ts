import type { LucideIcon } from "lucide-react";

/** Result types, in the order of the filter buttons. ← and → move between them. */
export const SEARCH_TYPES = [
  { id: "all", label: "All" },
  { id: "page", label: "Pages" },
  { id: "project", label: "Projects" },
  { id: "task", label: "Tasks" },
  { id: "setting", label: "Settings" },
  { id: "action", label: "Actions" },
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number]["id"];

export interface Command {
  id: string;
  type: Exclude<SearchType, "all">;
  label: string;
  /** Muted text after the label: where it lives, or what it is. */
  detail?: string;
  /** Section heading when the list is grouped. */
  section: string;
  keywords: string;
  icon: LucideIcon;
  run: () => void;
}

/** Filters by type and query; labels that start with the query come first, then other label matches. */
export function filterCommands(
  commands: readonly Command[],
  query: string,
  type: SearchType,
): Command[] {
  const q = query.trim().toLowerCase();
  const typed = type === "all" ? [...commands] : commands.filter((c) => c.type === type);
  if (!q) return typed;
  const score = (c: Command) => {
    const label = c.label.toLowerCase();
    if (label.startsWith(q)) return 0;
    if (label.includes(q)) return 1;
    return 2;
  };
  return typed
    .filter((c) => `${c.label} ${c.detail ?? ""} ${c.keywords}`.toLowerCase().includes(q))
    .sort((a, b) => score(a) - score(b));
}
