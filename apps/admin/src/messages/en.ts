/** Shell copy for the staff console. Screen copy lives with each screen until localization (11A). */
export const messages = {
  product: { name: "AgentForge", surface: "Staff console" },
  env: {
    label: "Staff environment",
    preview: "Isolated fixture preview · synthetic data · simulated decisions",
    integrated: "Integrated build",
  },
  nav: {
    label: "Console",
    skip: "Skip to content",
    openMenu: "Open navigation",
    closeMenu: "Close navigation",
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
  },
  preview: {
    persona: "Preview persona",
    personaHint:
      "Choosing a persona selects which synthetic principal the simulated decisions are made for. It grants nothing and does not exist in an integrated build.",
    reset: "Reset preview data",
    pool: "Approver pool",
    server: "Simulated server response: the administration API (3C) decides on the server.",
  },
} as const;
