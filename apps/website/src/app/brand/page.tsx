import type { Metadata } from "next";
import { colors, contrastRatio, type ColorTokens } from "@agentforge/ui/tokens";
import { AgentCore, agentStateLabel, type AgentState } from "@/components/agent/AgentCore";
import { Mark, Wordmark } from "@/components/brand/Logo";
import { PageHero } from "@/components/page/PageHero";
import { Callout } from "@/components/ui/Callout";
import { Section, SectionHeading } from "@/components/ui/Section";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Brand",
  description:
    "Internal reference for the provisional AgentForge brand: mark, wordmark, color tokens and type scale.",
  path: "/brand",
  noindex: true,
});

const SWATCHES: Array<{ key: keyof ColorTokens; name: string; on: keyof ColorTokens }> = [
  { key: "bg", name: "Background", on: "text" },
  { key: "surface1", name: "Surface 1", on: "text" },
  { key: "surface2", name: "Surface 2", on: "text" },
  { key: "text", name: "Text", on: "bg" },
  { key: "textMuted", name: "Text muted", on: "bg" },
  { key: "textSubtle", name: "Text subtle", on: "bg" },
  { key: "accent", name: "Accent", on: "bg" },
  { key: "ember", name: "Ember (preview labels)", on: "bg" },
  { key: "success", name: "Success", on: "bg" },
  { key: "warning", name: "Warning", on: "bg" },
  { key: "danger", name: "Danger", on: "bg" },
  { key: "info", name: "Info", on: "bg" },
];

const TYPE = [
  ["Display", "text-display", "From idea to production"],
  ["Headline", "text-headline", "Evidence an investigator can check"],
  ["Title", "text-title", "Bound approvals"],
  ["Body", "text-base", "Agents propose structured actions and policy decides what runs."],
  ["Eyebrow", "text-eyebrow", "Forensic readiness by design"],
] as const;

export default function BrandPage() {
  return (
    <>
      <PageHero
        eyebrow="Brand reference (internal)"
        title="AgentForge brand, provisional."
        lead="Original mark, wordmark and design tokens created for this project. Final brand approval rests with the owner. This page is excluded from the sitemap and from indexing."
      />
      <Section labelledBy="mark-title" containerSize="wide" className="pt-0 sm:pt-0">
        <SectionHeading
          id="mark-title"
          title="Mark and wordmark"
          lead="A forge-inspired A built from two strokes, with an evidence node where the crossbar would be: the point where work and proof meet."
        />
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          <div className="panel grid min-h-48 place-items-center p-8">
            <Wordmark />
          </div>
          <div className="panel grid min-h-48 place-items-center p-8">
            <Mark className="size-20 text-fg" />
          </div>
          <div className="grid min-h-48 place-items-center rounded-2xl border border-line bg-inverse p-8 text-on-inverse">
            <Mark className="size-20" />
          </div>
        </div>
        <Callout className="mt-6" title="Usage">
          Keep clear space equal to the node size around the mark. Do not recolor the node outside
          the accent token, add effects, or pair the mark with third-party logos.
        </Callout>
      </Section>

      <Section labelledBy="color-title" divider containerSize="wide">
        <SectionHeading
          id="color-title"
          title="Color tokens"
          lead="Contrast ratios are computed from the shared token package at build time. Text pairings target WCAG 2.2 AA (4.5:1) and primary text targets 7:1."
        />
        {(["dark", "light"] as const).map((theme) => (
          <div key={theme} className="mt-10">
            <h3 className="text-eyebrow mb-4">{theme} theme</h3>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {SWATCHES.map((s) => {
                const value = colors[theme][s.key];
                const ratio = contrastRatio(value, colors[theme][s.on]);
                return (
                  <li key={s.key} className="overflow-hidden rounded-xl border border-line">
                    <div className="h-16" style={{ background: value }} />
                    <div className="bg-surface-1 px-3 py-2.5">
                      <p className="text-[13px] text-fg">{s.name}</p>
                      <p className="font-mono text-[11px] text-subtle">{value}</p>
                      <p className="font-mono text-[11px] text-muted">
                        {ratio.toFixed(2)}:1 vs {s.on}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </Section>

      <Section labelledBy="type-title" divider containerSize="wide">
        <SectionHeading
          id="type-title"
          title="Typography"
          lead="Inter for interface and editorial text, JetBrains Mono for code, identifiers and labels. Both are self-hosted under the SIL Open Font License."
        />
        <ul className="mt-10 divide-y divide-line border-y border-line">
          {TYPE.map(([name, cls, sample]) => (
            <li key={name} className="grid items-baseline gap-3 py-6 md:grid-cols-[160px_1fr]">
              <span className="font-mono text-[12px] text-subtle">{name}</span>
              <span className={`${cls} text-fg`}>{sample}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section labelledBy="agent-title" divider containerSize="wide">
        <SectionHeading
          id="agent-title"
          title="Forge agent character"
          lead="An original geometric robot head. Eye color and shape carry the state; motion is secondary, decorative and stops under reduced motion. Never use it as a mascot in body copy or with speech bubbles."
        />
        <ul className="motion-settle mt-10 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {(Object.keys(agentStateLabel) as AgentState[]).map((state) => (
            <li key={state} className="panel flex flex-col items-center gap-3 p-5">
              <AgentCore state={state} size={120} />
              <span className="font-mono text-[12px] text-muted">{agentStateLabel[state]}</span>
            </li>
          ))}
          <li className="panel flex flex-col items-center justify-center gap-3 p-5">
            <AgentCore state="coding" compact size={40} />
            <span className="font-mono text-[12px] text-muted">Compact</span>
          </li>
        </ul>
      </Section>
    </>
  );
}
