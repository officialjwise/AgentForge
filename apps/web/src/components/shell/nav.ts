import { FolderKanban, House, Settings, Users, type LucideIcon } from "lucide-react";
import { messages } from "@/messages/en";

/**
 * Navigation registry. Only destinations that work today are listed (design section 1: keep future
 * capabilities out of active navigation until usable).
 */
export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Paths that also mark this item as the current section. */
  matches?: readonly string[];
}
export interface NavGroup {
  id: string;
  label: string;
  items: readonly NavItem[];
}

export const navGroups: readonly NavGroup[] = [
  {
    id: "workspace",
    label: messages.nav.groups.workspace,
    items: [
      { href: "/", label: messages.nav.home, icon: House },
      { href: "/projects", label: messages.nav.projects, icon: FolderKanban },
    ],
  },
  {
    id: "organization",
    label: messages.nav.groups.organization,
    items: [
      { href: "/members", label: messages.nav.members, icon: Users },
      { href: "/settings", label: messages.nav.settings, icon: Settings, matches: ["/organization"] },
    ],
  },
];

export function isCurrent(item: NavItem, pathname: string): boolean {
  if (item.href === "/") return pathname === "/";
  return [item.href, ...(item.matches ?? [])].some(
    (base) => pathname === base || pathname.startsWith(`${base}/`),
  );
}

export interface Crumb {
  label: string;
  href?: string;
}

/** Breadcrumb trail (after the organization) for each route. The page header owns the primary action. */
export function pageContext(pathname: string): { crumbs: Crumb[] } {
  if (pathname === "/") return { crumbs: [{ label: messages.nav.home }] };
  if (pathname === "/projects")
    return { crumbs: [{ label: messages.nav.projects }] };
  if (pathname === "/projects/new")
    return { crumbs: [{ label: messages.nav.projects, href: "/projects" }, { label: messages.action.newProject }] };
  if (pathname === "/members")
    return { crumbs: [{ label: messages.nav.members }] };
  if (pathname === "/settings") return { crumbs: [{ label: messages.nav.settings }] };
  if (pathname === "/organization/policy")
    return { crumbs: [{ label: messages.nav.settings, href: "/settings" }, { label: "Organization policy" }] };
  return { crumbs: [{ label: "Not found" }] };
}
