import type { PanelId } from "./panels";

/**
 * Visual grouping of the console's destinations in the sidebar. Grouping changes nothing about
 * which panels exist or who may open them: visibility still comes from the permission matrix
 * (panelVisible), and every destination is also reachable through search.
 */
export interface NavGroup {
  id: string;
  label: string | null;
  items: PanelId[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
  { id: "home", label: null, items: ["overview", "approvals"] },
  {
    id: "identity",
    label: "Identity & access",
    items: ["staff", "access", "recovery", "walkthroughs"],
  },
  { id: "customers", label: "Customers & billing", items: ["organizations", "support", "finance"] },
  { id: "operations", label: "Operations", items: ["infrastructure", "ai_operations", "releases"] },
  { id: "security", label: "Security & compliance", items: ["security", "audit"] },
  { id: "platform", label: "Platform", items: ["configuration"] },
];
