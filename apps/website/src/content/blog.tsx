import Link from "next/link";
import type { ReactNode } from "react";
import type { BlogSlug } from "./routes";

export interface BlogPost {
  slug: BlogSlug;
  title: string;
  date: string;
  author: string;
  summary: string;
  body: ReactNode;
}

export const posts: BlogPost[] = [
  {
    slug: "evidence-not-logs",
    title: "Evidence is not the same thing as logs",
    date: "2026-12-06",
    author: "AgentForge team",
    summary:
      "Why AgentForge treats forensic evidence as its own plane, separate from diagnostic telemetry, and what that means for AI-assisted engineering.",
    body: (
      <>
        <p>
          When an AI agent changes code, runs a command or triggers a deployment, most tools leave
          behind logs. Logs are useful for debugging. They are not, on their own, evidence. They are
          often sampled, mutable, written by the same system they describe, and missing the context
          needed to connect one action to the next.
        </p>
        <h2>Two planes, two purposes</h2>
        <p>
          AgentForge is designed with a telemetry plane for diagnostics and a separate forensic
          plane for acquisition, integrity, custody and correlation. Required evidence is never
          sampled the way metrics are. Evidence records carry hashes, signatures, sequence numbers
          and coverage indicators, and they are stored with retention controls rather than rotated
          away.
        </p>
        <h2>Agent claims are not facts</h2>
        <p>
          An agent saying it ran the tests is a claim. A real exit code from the runtime, a process
          observed by an independent runtime sensor in the expected workspace and a CI attestation
          over the same commit are evidence. The platform keeps those apart and labels every link as
          observed, corroborated, inferred or unknown.
        </p>
        <h2>Being honest about limits</h2>
        <p>
          A fully compromised host can lie. Signing a record proves who signed it, not that the
          source told the truth. Gaps in a sequence suggest loss but cannot prove what was lost. We
          think stating these limits plainly is part of building something investigators can trust.
          Read more in the <Link href="/docs/coverage-limits">coverage limits</Link> documentation.
        </p>
      </>
    ),
  },
  {
    slug: "building-in-phases",
    title: "Why we are building AgentForge in phases",
    date: "2026-12-06",
    author: "AgentForge team",
    summary:
      "Each phase ends with a working slice, real test evidence and an owner review. Here is the order and the reasoning behind it.",
    body: (
      <>
        <p>
          AgentForge covers a lot of ground: agents, an editor, a CLI, a web workspace, cloud
          delivery, security and forensic readiness. Building all of it at once would produce a
          collection of disconnected demos. We are building it in phases instead.
        </p>
        <h2>The rule for every phase</h2>
        <p>
          Every phase ends with a working vertical slice, reproducible test evidence, updated
          documentation and an owner review. A phase is not done because its directories exist or
          because a screen looks finished.
        </p>
        <h2>Why the website came first</h2>
        <p>
          The public site defines the product narrative, the brand and a shared design token system
          that later surfaces can reuse. It does not depend on any other part of the platform, so it
          can be built and reviewed while the engineering foundation is prepared.
        </p>
        <h2>Why the sensor comes next</h2>
        <p>
          After the foundation, the first platform module is ForgeSensor, the runtime evidence
          collector. Forensic readiness depends on independently collected evidence, so we prove
          that part early, in an isolated lab, before building the agent runtime on top of it.
          Follow progress on the <Link href="/changelog">changelog</Link>.
        </p>
      </>
    ),
  },
];

export function getPost(slug: string) {
  return posts.find((p) => p.slug === slug);
}
