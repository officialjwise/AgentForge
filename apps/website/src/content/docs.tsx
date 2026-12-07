import Link from "next/link";
import type { ReactNode } from "react";
import type { DocsSlug } from "./routes";

/**
 * Public documentation for Phase 0A. These pages explain planned concepts; they contain no
 * install commands, API keys or examples for software that does not exist yet.
 */
export interface DocPage {
  slug: DocsSlug;
  title: string;
  group: "Start here" | "Concepts" | "Reference";
  summary: string;
  /** Extra search terms. Headings are indexed automatically. */
  keywords: string[];
  headings: Array<{ id: string; text: string }>;
  body: ReactNode;
}

const H2 = ({ id, children }: { id: string; children: ReactNode }) => (
  <h2 id={id} className="scroll-mt-24">
    {children}
  </h2>
);

export const docs: DocPage[] = [
  {
    slug: "getting-started",
    title: "Getting started",
    group: "Start here",
    summary: "What AgentForge is, what exists today and how the documentation is organized.",
    keywords: ["introduction", "overview", "install", "status", "preview"],
    headings: [
      { id: "what-it-is", text: "What AgentForge is" },
      { id: "what-exists", text: "What exists today" },
      { id: "how-to-read", text: "How to read these docs" },
      { id: "next-steps", text: "Next steps" },
    ],
    body: (
      <>
        <H2 id="what-it-is">What AgentForge is</H2>
        <p>
          AgentForge is a governed AI software engineering platform. It helps individuals and
          organizations design, implement, review, test, deploy, operate, secure and investigate
          software. Agents propose structured actions; a deterministic harness and policy engine
          decide what runs, in which workspace, and record what actually happened.
        </p>
        <p>
          The differentiator is forensic readiness by design: the platform is built so that work
          done by people and agents can be linked to independently collected evidence, with the
          uncertainty stated.
        </p>
        <H2 id="what-exists">What exists today</H2>
        <p>
          <strong>Only this website.</strong> It is Phase 0A of the delivery plan and runs as a
          private local preview. There is no account system, no download, no hosted service and no
          API yet. Every product page carries a status label, and every product visual is labeled as
          a concept preview or an illustrative demo.
        </p>
        <p>
          The next phases build the engineering foundation and then ForgeSensor, the runtime
          evidence collector. The <Link href="/changelog">changelog</Link> records what has actually
          shipped.
        </p>
        <H2 id="how-to-read">How to read these docs</H2>
        <ul>
          <li>
            <strong>Concepts</strong> describe the planned design: the lifecycle, governance,
            evidence, backends and surfaces.
          </li>
          <li>
            <strong>Reference</strong> pages state limits and guarantees, including what the
            platform will not claim.
          </li>
          <li>
            Installation guides, API references and SDK examples will be added only when there is
            real software to install and call.
          </li>
        </ul>
        <H2 id="next-steps">Next steps</H2>
        <p>
          Start with <Link href="/docs/lifecycle">the lifecycle</Link>, then read about{" "}
          <Link href="/docs/governance">governance</Link> and{" "}
          <Link href="/docs/evidence">evidence</Link>.
        </p>
      </>
    ),
  },
  {
    slug: "lifecycle",
    title: "The engineering lifecycle",
    group: "Concepts",
    summary:
      "How Forge moves from an idea to production through gated stages and versioned artifacts.",
    keywords: ["srs", "requirements", "design", "architecture", "approval", "gates", "artifacts"],
    headings: [
      { id: "stages", text: "Stages and gates" },
      { id: "focused", text: "Focused tasks" },
      { id: "artifacts", text: "Versioned artifacts" },
    ],
    body: (
      <>
        <p>
          Given an idea such as &ldquo;build an inventory management system&rdquo;, Forge behaves
          like a disciplined engineering organization. It does not start by generating code.
        </p>
        <H2 id="stages">Stages and gates</H2>
        <table>
          <thead>
            <tr>
              <th scope="col">Stage</th>
              <th scope="col">Deliverables</th>
              <th scope="col">Gate</th>
            </tr>
          </thead>
          <tbody>
            {[
              [
                "Discovery",
                "Goals, users, scope, assumptions, constraints, risks",
                "Brief accepted",
              ],
              [
                "Requirements",
                "Versioned SRS with IDs and acceptance criteria",
                "Requirements approved",
              ],
              [
                "Design",
                "Architecture views, data model, API contracts, ADRs",
                "Architecture approved",
              ],
              ["UI and UX", "Journeys, wireframes, tokens, responsive previews", "Design approved"],
              [
                "Infrastructure and security",
                "Topology, IAM, threat model, cost, capture plan",
                "Security approved",
              ],
              [
                "Implementation planning",
                "Work breakdown, test strategy, rollback plans",
                "Scope approved",
              ],
              [
                "Build",
                "Isolated workspace, code, tests, reviewable diffs",
                "Quality and security gates",
              ],
              [
                "Review and delivery",
                "Reviews, CI, scans, SBOM, provenance, PR",
                "Required reviewers and checks",
              ],
              [
                "Deployment",
                "Signed digest promotion, health checks, rollback",
                "Environment approval",
              ],
              [
                "Operation",
                "Metrics, alerts, cases, remediation",
                "Incident and retention policies",
              ],
            ].map(([stage, del, gate]) => (
              <tr key={stage}>
                <td>{stage}</td>
                <td>{del}</td>
                <td>{gate}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <H2 id="focused">Focused tasks</H2>
        <p>
          Bug fixes, reviews, refactors, explanations, test generation and incident work use
          planning and risk gates proportional to the change. A spelling fix does not need an SRS.
        </p>
        <H2 id="artifacts">Versioned artifacts</H2>
        <p>
          Requirements, designs, wireframes and plans are stored as records with an ID, revision,
          status (draft, in review, approved, superseded or rejected), content hash, author, related
          requirements, approvals and timestamps. Editing an approved artifact invalidates the
          approvals that depend on it, and a preview never counts as an approval.
        </p>
      </>
    ),
  },
  {
    slug: "governance",
    title: "Governance and approvals",
    group: "Concepts",
    summary: "Deterministic policy decisions, bound approvals, budgets and separation of duties.",
    keywords: ["policy", "approval", "permissions", "budget", "rbac", "modes", "security"],
    headings: [
      { id: "policy", text: "Policy before execution" },
      { id: "bound", text: "Bound approvals" },
      { id: "budgets", text: "Budgets and control" },
      { id: "duties", text: "Separation of duties" },
    ],
    body: (
      <>
        <H2 id="policy">Policy before execution</H2>
        <p>
          Every externally consequential action passes a deterministic policy decision before it
          runs. The decision considers the tool, scope, tenant, environment and risk. A language
          model cannot override it, and no prompt can grant an agent new permissions.
        </p>
        <H2 id="bound">Bound approvals</H2>
        <p>
          When policy requires a human, the approval is bound to the exact action: tool and schema
          version, normalized arguments, tenant, resource, environment, expiry and a one-time nonce.
          Policy is evaluated again immediately before execution.
        </p>
        <H2 id="budgets">Budgets and control</H2>
        <ul>
          <li>Step, token, time, cost, concurrency and output limits per run.</li>
          <li>Pause, resume and cancel at any time, with checkpoints at tool boundaries.</li>
          <li>Ambiguous side-effecting tools are never retried automatically.</li>
        </ul>
        <H2 id="duties">Separation of duties</H2>
        <p>
          Agent roles have separate permissions. Reviewers cannot approve their own work, the
          coordinator cannot raise another agent&rsquo;s privileges, and high-risk changes need a
          different human or role to review them.
        </p>
      </>
    ),
  },
  {
    slug: "evidence",
    title: "Evidence and provenance",
    group: "Concepts",
    summary:
      "The evidence envelope, integrity, chain of custody and how relationships are labeled.",
    keywords: [
      "forensics",
      "custody",
      "hash",
      "signature",
      "provenance",
      "timeline",
      "sensor",
      "telemetry",
    ],
    headings: [
      { id: "sources", text: "Evidence sources" },
      { id: "integrity", text: "Integrity and authenticity" },
      { id: "relationships", text: "Labeled relationships" },
      { id: "custody", text: "Chain of custody" },
    ],
    body: (
      <>
        <H2 id="sources">Evidence sources</H2>
        <ul>
          <li>Agent tool invocations, policy decisions, approvals and responses.</li>
          <li>Git provider activity, CI attestations and artifact digests.</li>
          <li>Deployment changes and cloud audit trails.</li>
          <li>ForgeSensor runtime observations from authorized workloads on supported hosts.</li>
        </ul>
        <p>Evidence produced by an agent is untrusted until corroborated where possible.</p>
        <H2 id="integrity">Integrity and authenticity</H2>
        <p>
          Records use a versioned canonical envelope, domain-separated SHA-256 hashing, signed
          batches and per-source hash chains with external checkpoints. Transport security, hash
          integrity and source authenticity are treated as three different properties.
        </p>
        <H2 id="relationships">Labeled relationships</H2>
        <p>
          Each link in the provenance graph is marked <strong>observed</strong>,{" "}
          <strong>corroborated</strong>, <strong>inferred</strong> or <strong>unknown</strong>, with
          supporting evidence IDs, the method used and a confidence level. Time proximity alone is
          never treated as attribution.
        </p>
        <H2 id="custody">Chain of custody</H2>
        <p>
          Acquisition, transfer, verification, access, derivation, case association, export, hold
          and disposition are recorded with the actor, time, reason, scope and hashes. An
          independent CLI verifies evidence offline, without any model involved.
        </p>
      </>
    ),
  },
  {
    slug: "backends",
    title: "Backends and isolation",
    group: "Concepts",
    summary: "Local, container, remote VM and managed cloud backends, and what each can guarantee.",
    keywords: [
      "docker",
      "vm",
      "sandbox",
      "runtime",
      "isolation",
      "egress",
      "cloud",
      "aws",
      "local",
    ],
    headings: [
      { id: "modes", text: "Backend modes" },
      { id: "defaults", text: "Sandbox defaults" },
      { id: "switching", text: "Switching backends" },
    ],
    body: (
      <>
        <H2 id="modes">Backend modes</H2>
        <ul>
          <li>
            <strong>Local:</strong> explicit workspace authorization and least privilege. Trusted
            local execution is opt-in and shows its different guarantees.
          </li>
          <li>
            <strong>Docker:</strong> an isolated container per run, never with the host Docker
            socket inside the agent.
          </li>
          <li>
            <strong>Remote VM or server:</strong> enrolled with mutual authentication.
          </li>
          <li>
            <strong>Managed cloud sandbox:</strong> short-lived identity, quotas and teardown.
          </li>
        </ul>
        <H2 id="defaults">Sandbox defaults</H2>
        <p>
          Non-root, read-only root where compatible, resource quotas, egress denied by default, a
          secret broker, no ambient cloud credentials and hard timeouts. A container boundary alone
          is not considered sufficient for hostile code.
        </p>
        <H2 id="switching">Switching backends</H2>
        <p>
          You can switch backends without losing project context. A running task is never moved
          silently; migration needs an explicit checkpoint, hash verification and a new attempt
          linked to the original run.
        </p>
      </>
    ),
  },
  {
    slug: "surfaces",
    title: "Product surfaces",
    group: "Concepts",
    summary:
      "Forge CLI, the VS Code extension, Forge IDE and Forge Web, and how they share contracts.",
    keywords: ["cli", "ide", "extension", "vscode", "web", "editor", "desktop"],
    headings: [
      { id: "surfaces", text: "The four surfaces" },
      { id: "shared", text: "Shared contracts" },
    ],
    body: (
      <>
        <H2 id="surfaces">The four surfaces</H2>
        <ul>
          <li>
            <strong>Forge CLI:</strong> interactive and non-interactive runs with machine-readable
            output and exit codes.
          </li>
          <li>
            <strong>VS Code extension:</strong> chat, plans, diffs, approvals and evidence in an
            existing editor. Validated before the desktop editor.
          </li>
          <li>
            <strong>Forge IDE:</strong> a branded desktop editor based on Code - OSS.
          </li>
          <li>
            <strong>Forge Web:</strong> the organization workspace for runs, approvals, deployments,
            investigations and administration.
          </li>
        </ul>
        <H2 id="shared">Shared contracts</H2>
        <p>
          All surfaces use the same versioned API contracts and the same authorization, so a run
          started in the CLI can be reviewed in Forge Web and resumed in the IDE. No secrets ship in
          any client.
        </p>
      </>
    ),
  },
  {
    slug: "api",
    title: "API and SDK",
    group: "Reference",
    summary:
      "The planned public API, SDKs and MCP interfaces. Nothing here is callable yet; no endpoints exist and no keys are issued.",
    keywords: [
      "api",
      "sdk",
      "rest",
      "openapi",
      "typescript",
      "python",
      "mcp",
      "webhooks",
      "errors",
    ],
    headings: [
      { id: "status", text: "Status" },
      { id: "rest", text: "REST API design" },
      { id: "sdks", text: "SDKs" },
      { id: "mcp", text: "MCP and tools" },
      { id: "events", text: "Webhooks and live activity" },
    ],
    body: (
      <>
        <H2 id="status">Status</H2>
        <p>
          The API is planned for the identity and control plane phase. There is no public endpoint,
          no API key and no SDK package today, so this page has no code samples. It describes the
          conventions the API is being designed to follow.
        </p>
        <H2 id="rest">REST API design</H2>
        <ul>
          <li>Versioned routes described by an OpenAPI document, with generated typed clients.</li>
          <li>
            Strict input validation and stable, typed error codes. Error message text is never a
            contract.
          </li>
          <li>A correlation ID on every request and response.</li>
          <li>Cursor pagination for collections that can grow without bound.</li>
          <li>Idempotency keys for every request with side effects.</li>
          <li>Scopes, rate limits and retry semantics documented per endpoint.</li>
        </ul>
        <H2 id="sdks">SDKs</H2>
        <p>
          TypeScript and Python SDKs will be generated from the same contracts the CLI, the IDE
          surfaces and Forge Web use, so every client sees the same permissions and the same errors.
          Packages will be distributed privately until a public release is approved.
        </p>
        <H2 id="mcp">MCP and tools</H2>
        <p>
          A secure MCP gateway will register first-party and approved third-party servers, validate
          tool schemas and versions, and bind every approval to one exact action. Evidence tools are
          read-only for agents. See <Link href="/docs/governance">governance</Link>.
        </p>
        <H2 id="events">Webhooks and live activity</H2>
        <p>
          Live run activity is planned over server-sent events. Outgoing webhooks will be signed,
          carry a delivery ID and a timestamp for replay protection, and be safe to process more
          than once.
        </p>
      </>
    ),
  },
  {
    slug: "coverage-limits",
    title: "Coverage limits and guarantees",
    group: "Reference",
    summary: "What AgentForge will not claim, and how gaps and uncertainty are reported.",
    keywords: [
      "limits",
      "guarantees",
      "admissibility",
      "compromise",
      "gaps",
      "uncertainty",
      "claims",
    ],
    headings: [
      { id: "not-claimed", text: "What is not claimed" },
      { id: "reported", text: "What is reported instead" },
      { id: "website", text: "About this website" },
    ],
    body: (
      <>
        <H2 id="not-claimed">What is not claimed</H2>
        <ul>
          <li>Legal admissibility of evidence, or perfect attribution.</li>
          <li>Exhaustive capture of all file, process or network activity.</li>
          <li>Truthful events from a fully compromised host or operating system.</li>
          <li>Exactly-once distributed delivery.</li>
          <li>Compliance certifications or service levels before independent validation.</li>
          <li>Correctness of agent output. Agents are governed, not guaranteed.</li>
        </ul>
        <H2 id="reported">What is reported instead</H2>
        <p>
          Sequence gaps, missing heartbeats, unsupported collection points, dropped events,
          redactions, missing sensors and clock uncertainty are surfaced in timelines and case
          reports. Competing explanations are shown where the evidence allows more than one.
        </p>
        <H2 id="website">About this website</H2>
        <p>
          This site makes no network requests to third parties, sets no tracking cookies and
          collects no evidence or personal data. Interactive demos run only in your browser with
          synthetic data.
        </p>
      </>
    ),
  },
];

export function getDoc(slug: string): DocPage | undefined {
  return docs.find((d) => d.slug === slug);
}

/** Plain-text search index, safe to pass to a client component. */
export const docsSearchIndex = docs.map((d) => ({
  slug: d.slug,
  title: d.title,
  group: d.group,
  summary: d.summary,
  terms: [d.title, d.summary, ...d.keywords, ...d.headings.map((h) => h.text)]
    .join(" ")
    .toLowerCase(),
}));
