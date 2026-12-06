import type { Metadata } from "next";
import { PageHero } from "@/components/page/PageHero";
import { PhaseList } from "@/components/sections/PhaseList";
import { Section, SectionHeading } from "@/components/ui/Section";
import { changelog } from "@/content/changelog";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Changelog",
  description:
    "What has actually shipped in AgentForge, by date and phase, plus the full delivery roadmap.",
  path: "/changelog",
});

export default function ChangelogPage() {
  return (
    <>
      <PageHero
        eyebrow="Changelog"
        title="What has actually shipped."
        lead="Entries are added only when something is delivered and verified. Plans live in the roadmap below, not here."
      />
      <Section labelledBy="entries-title" containerSize="wide" className="pt-0 sm:pt-0">
        <h2 id="entries-title" className="sr-only">
          Entries
        </h2>
        <ol className="border-l border-line">
          {changelog.map((entry) => (
            <li key={entry.date + entry.title} className="relative pb-12 pl-8 sm:pl-12">
              <span
                aria-hidden="true"
                className="absolute top-1.5 -left-[5px] size-2.5 rounded-full bg-accent ring-4 ring-bg"
              />
              <div className="grid gap-4 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-10">
                <div>
                  <time dateTime={entry.date} className="font-mono text-[13px] text-fg">
                    {entry.date}
                  </time>
                  <p className="mt-1 font-mono text-[12px] text-subtle">{entry.phase}</p>
                </div>
                <div className="max-w-3xl">
                  <h3 className="text-2xl text-fg">{entry.title}</h3>
                  <ul className="prose-af mt-4 text-[15px]">
                    {entry.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </li>
          ))}
        </ol>
      </Section>
      <Section labelledBy="roadmap-title" divider containerSize="wide">
        <SectionHeading
          id="roadmap-title"
          eyebrow="Roadmap"
          title="Delivery phases."
          lead="Each phase ends with a working slice, real test evidence and an owner review before the next begins."
        />
        <PhaseList className="mt-10" />
      </Section>
    </>
  );
}
