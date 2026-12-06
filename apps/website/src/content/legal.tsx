import type { ReactNode } from "react";
import type { LegalSlug } from "./routes";

export interface LegalDoc {
  slug: LegalSlug;
  title: string;
  summary: string;
  draft: boolean;
  body: ReactNode;
}

export const legalDocs: LegalDoc[] = [
  {
    slug: "privacy",
    title: "Privacy policy (draft)",
    summary:
      "A working draft describing how AgentForge intends to handle personal data. Not in effect.",
    draft: true,
    body: (
      <>
        <h2>Status of this document</h2>
        <p>
          This is a working draft prepared during development. It has not been reviewed by counsel,
          is not in effect and creates no obligations. A reviewed policy will be published before
          any account, form or hosted service collects personal data.
        </p>
        <h2>This website today</h2>
        <ul>
          <li>No forms, accounts, analytics, advertising tags or tracking cookies.</li>
          <li>No requests to third-party origins; fonts and assets are served locally.</li>
          <li>Your theme preference is stored only in your browser&rsquo;s local storage.</li>
        </ul>
        <h2>Intended principles for the platform</h2>
        <ul>
          <li>Collect the minimum needed for the service and for authorized evidence capture.</li>
          <li>
            Never store raw secrets, full prompts, source files or payloads without explicit scope,
            consent or organizational policy, encryption and a retention period.
          </li>
          <li>
            Tenant-configured region, retention, export and deletion, with legal hold handled
            explicitly.
          </li>
          <li>
            Payment details handled only by a hosted payment provider; raw card data never touches
            AgentForge systems.
          </li>
        </ul>
        <h2>Controller and contact</h2>
        <p>
          AgentForge is developed by J-Wise Tech Solutions. Jurisdiction, data controller details
          and a privacy contact will be stated in the reviewed policy.
        </p>
      </>
    ),
  },
  {
    slug: "terms",
    title: "Terms of service (draft)",
    summary: "A working draft of the terms that will govern use of AgentForge. Not in effect.",
    draft: true,
    body: (
      <>
        <h2>Status of this document</h2>
        <p>
          This is a working draft. It has not been reviewed by counsel, is not in effect and creates
          no obligations for you or for J-Wise Tech Solutions. No service is offered under it.
        </p>
        <h2>Topics the reviewed terms will cover</h2>
        <ul>
          <li>Accounts, organizations, seats and acceptable use.</li>
          <li>Plans, billing, renewals, cancellation, downgrades and refunds.</li>
          <li>Customer content, model providers and data processing.</li>
          <li>Agent output: governed and reviewable, never guaranteed correct.</li>
          <li>Security testing limited to owned or authorized targets.</li>
          <li>Service levels, if any, and their measurement.</li>
          <li>Governing law and jurisdiction.</li>
        </ul>
        <h2>Ownership</h2>
        <p>
          AgentForge is proprietary software owned by J-Wise Tech Solutions. Third-party components
          remain under their own licenses; see the third-party notices.
        </p>
      </>
    ),
  },
  {
    slug: "notices",
    title: "Third-party notices",
    summary: "Open-source software and fonts used by this website, with their licenses.",
    draft: false,
    body: (
      <>
        <p>
          This website is built with the following open-source software. Each component remains
          under its own license. The complete repository inventory is maintained in{" "}
          <code>THIRD_PARTY_NOTICES.md</code>.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Component</th>
              <th scope="col">Use</th>
              <th scope="col">License</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["Next.js", "Web framework", "MIT"],
              ["React and React DOM", "UI library", "MIT"],
              ["Tailwind CSS", "Styling", "MIT"],
              ["Lucide (lucide-react)", "Icons", "ISC"],
              ["Inter (via Fontsource)", "Sans-serif typeface", "SIL Open Font License 1.1"],
              [
                "JetBrains Mono (via Fontsource)",
                "Monospace typeface",
                "SIL Open Font License 1.1",
              ],
            ].map(([c, u, l]) => (
              <tr key={c}>
                <td>{c}</td>
                <td>{u}</td>
                <td>{l}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          The AgentForge name, wordmark and mark are provisional brand assets of J-Wise Tech
          Solutions, created for this project. Product visuals on this site are original concept
          illustrations built in code.
        </p>
      </>
    ),
  },
];

export function getLegalDoc(slug: string) {
  return legalDocs.find((d) => d.slug === slug);
}
