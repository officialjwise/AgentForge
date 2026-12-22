/**
 * Shared message resources for the shell (design section 2: copy and labels live in message
 * resources, not scattered through components). English only today; the structure is the seam for
 * localization. Page-specific prose stays next to its page until a second locale exists.
 */
export const messages = {
  product: { name: "AgentForge", surface: "Workspace" },
  fixture: {
    label: "Isolated fixture preview",
    banner:
      "Synthetic data. No backend, sign-in or saved changes: this screen shows layout and states only.",
  },
  nav: {
    label: "Primary",
    groups: { workspace: "Workspace", organization: "Organization" },
    home: "Home",
    projects: "Projects",
    members: "Members",
    settings: "Settings",
    skip: "Skip to content",
    openMenu: "Open navigation menu",
    closeMenu: "Close navigation menu",
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
  },
  action: {
    newProject: "New project",
    inviteMember: "Invite member",
  },
} as const;
