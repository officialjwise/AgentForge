/**
 * The AgentForge product film. The editable source is apps/explainer (Remotion); its render
 * script writes the files below into public/media/explainer/. The transcript is the narration
 * script (apps/explainer/narration/script.json) and must match the captions file: a unit test
 * compares them.
 */

const base = "/media/explainer";

export type FilmQuality = "1080p" | "720p";

export interface FilmSource {
  src: string;
  type: string;
  quality: FilmQuality;
}

export const film = {
  title: "AgentForge product film",
  durationSeconds: 271,
  /** Shown on the player. */
  durationLabel: "4:31",
  /** Spoken in accessible names. */
  durationText: "4 minutes 31 seconds",
  width: 1920,
  height: 1080,
  /** Approximate download size of the 1080p MP4, shown so visitors on mobile data can decide. */
  sizeLabel: "about 45 MB",
  /** Viewports narrower than this (CSS px) get the 720p file. */
  narrowViewport: 768,
  /**
   * H.264 plays nearly everywhere; VP9 covers browsers without H.264. The 720p file is for
   * phones and other narrow viewports. `pickFilmSource` chooses between them.
   */
  sources: [
    {
      src: `${base}/explainer-1080p.mp4`,
      type: 'video/mp4; codecs="avc1.640029, mp4a.40.2"',
      quality: "1080p",
    },
    {
      src: `${base}/explainer-720p.mp4`,
      type: 'video/mp4; codecs="avc1.64001f, mp4a.40.2"',
      quality: "720p",
    },
    {
      src: `${base}/explainer-1080p.webm`,
      type: 'video/webm; codecs="vp9, opus"',
      quality: "1080p",
    },
  ] as readonly FilmSource[],
  captions: { src: `${base}/captions.en.vtt`, srcLang: "en", label: "English" },
  poster: {
    src: `${base}/poster-1280.webp`,
    srcSet: `${base}/poster-1280.webp 1280w, ${base}/poster.webp 1920w`,
    full: `${base}/poster.webp`,
  },
} as const;

/**
 * The file to play: 720p H.264 on narrow viewports and 1080p H.264 elsewhere, with the WebM as
 * the fallback where H.264 is not supported. `canPlay` wraps `HTMLMediaElement.canPlayType`.
 */
export function pickFilmSource(
  canPlay: (type: string) => boolean,
  viewportWidth: number,
): FilmSource {
  const [hd, sd, webm] = film.sources as readonly [FilmSource, FilmSource, FilmSource];
  const order = viewportWidth < film.narrowViewport ? [sd, webm, hd] : [hd, webm, sd];
  return order.find((s) => canPlay(s.type)) ?? order[0]!;
}

export interface TranscriptChapter {
  chapter: string;
  lines: string[];
}

/** Narration, by chapter: the 14 chapters of the film, generated from the narration script. */
export const transcript: TranscriptChapter[] = [
  {
    chapter: "Why it matters",
    lines: [
      "Every organization runs on software.",
      "But building it is only part of the challenge.",
      "Teams have to plan together, deliver on time, and ship securely.",
      "They need to understand what is really happening inside their systems.",
      "And when something goes wrong, they need evidence they can trust.",
    ],
  },
  {
    chapter: "AgentForge",
    lines: [
      "This is AgentForge.",
      "One intelligent engineering platform, developed by J-Wise Tech Solutions.",
    ],
  },
  {
    chapter: "The lifecycle",
    lines: [
      "It is being built to connect the whole journey, from the first idea to production and beyond.",
      "Planning, design, code, testing, security, deployment, monitoring and investigation.",
      "One ecosystem, where people and AI agents work side by side.",
    ],
  },
  {
    chapter: "Plan and collaborate",
    lines: [
      "It starts in a shared workspace.",
      "Describe an idea, and AgentForge helps your team turn it into requirements, milestones and tasks, with owners, dependencies and blockers in plain view.",
      "Managers assign the work, and agents take on what they are given.",
      "As code, tests and approvals land, the plan keeps itself up to date.",
    ],
  },
  {
    chapter: "Design before code",
    lines: [
      "Design comes before code.",
      "Architects and designers review the architecture, the wireframes and the interface, and nothing is built until it is approved.",
    ],
  },
  {
    chapter: "Build and verify",
    lines: [
      "Then the agents get to work.",
      "ForgeCore plans each task, and ForgeHarness carries it out, one authorized step at a time.",
      "ForgeRuntime gives every task an isolated workspace, where ForgeTerminal runs real commands.",
      "ForgeIndex finds the right code, and ForgeMemory keeps the context.",
      "ForgeTest runs the real tests. ForgeBrowser checks the running app. And ForgeArtifacts keeps every result.",
      "A reviewer agent checks the change, and an engineer makes the final call.",
    ],
  },
  {
    chapter: "Surfaces and identity",
    lines: [
      "Work where you already work: in Forge IDE, the Forge Extension, the Forge CLI, or Forge Web.",
      "ForgeIdentity gives every person and every agent one identity, with only the access their role allows.",
    ],
  },
  {
    chapter: "ForgeMCP",
    lines: [
      "Agents are only as useful as the work they can actually do.",
      "ForgeMCP connects them to the tools your teams rely on: repositories, files, databases, build systems, browsers, cloud infrastructure and more.",
      "Every request is checked against scoped permissions.",
      "Sensitive actions wait for a person, and every tool call leaves a record.",
    ],
  },
  {
    chapter: "ForgeDeploy",
    lines: [
      "When a change is approved, ForgeDeploy takes it to production with the same care.",
      "Reviewed, tested and scanned, it is built once, then verified and signed.",
      "It proves itself in staging, and a named person approves the release.",
      "Then it rolls out gradually, while ForgeObserve watches its health, with a rollback ready if it is needed.",
    ],
  },
  {
    chapter: "ForgeSensor",
    lines: [
      "Once software is running, ForgeSensor is designed to show what is actually happening inside it.",
      "Processes, files, network connections and runtime events, observed at the system level.",
      "And it is honest about what it cannot see.",
    ],
  },
  {
    chapter: "ForgeShield",
    lines: [
      "ForgeShield watches for risk across the whole lifecycle: vulnerable dependencies, exposed secrets, unusual behavior at runtime.",
      "When something looks wrong, it raises a finding for the security team.",
    ],
  },
  {
    chapter: "ForgeForensics",
    lines: [
      "And when an incident demands answers, ForgeForensics is designed to be ready, because the evidence is preserved from the start.",
      "An investigator opens a case, and the timeline comes together: what happened, when, and which people, processes and agents were involved.",
      "Every record is sealed, verified, and tracked through a chain of custody.",
      "A forensic assistant helps organize the evidence and suggests the next question, always separating what was observed from what is inferred, and what is still unknown.",
      "The investigator stays in charge of the findings, and the report is ready for independent review.",
      "For incident response, audits and AI governance, that means answers backed by evidence.",
    ],
  },
  {
    chapter: "Governance",
    lines: [
      "Through it all, people stay in control.",
      "Policy decides what agents may do. Roles define who can approve. And every decision is on the record.",
    ],
  },
  {
    chapter: "Closing",
    lines: [
      "From the first idea to the final deployment.",
      "From everyday engineering to the moments that demand answers.",
      "AgentForge. One intelligent platform for building, securing, operating and understanding software.",
      "Developed by J-Wise Tech Solutions. In development now.",
    ],
  },
];
