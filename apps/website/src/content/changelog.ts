/**
 * Changelog entries. Only record what actually happened, with the date it happened. Entries
 * must match CHANGELOG.md in the repository.
 */
export interface ChangelogEntry {
  date: string;
  phase: string;
  title: string;
  items: string[];
}

export const changelog: ChangelogEntry[] = [
  {
    date: "2026-12-06",
    phase: "Phase 0A",
    title: "Public website, local preview",
    items: [
      "First implemented AgentForge surface: this multipage public website, built with Next.js and TypeScript in strict mode.",
      "Original brand mark, wordmark and provisional design tokens in a shared package, with dark and light themes.",
      "Interactive, clearly labeled concept previews and illustrative demos running only in the browser with synthetic data.",
      "Honest availability labels on every capability. No downloads, accounts, checkout or forms are live.",
      "Repository foundation, planning documents and phase prompts for the rest of the platform.",
    ],
  },
];
