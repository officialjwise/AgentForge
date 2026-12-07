import Link from "next/link";
import { FilmPlayer } from "@/components/film/FilmPlayer";
import { Container } from "@/components/ui/Container";
import { transcript } from "@/content/film";
import { site } from "@/lib/site";

/**
 * "Watch AgentForge in action": the product film as the hero's visual, directly under the
 * headline, with its transcript and the note about what the film shows.
 */
export function FilmSection() {
  return (
    <section
      id="film"
      aria-labelledby="film-title"
      className="relative scroll-mt-20 overflow-x-clip pb-20 sm:pb-28"
    >
      <Container size="wide">
        <h2 id="film-title" className="sr-only">
          Watch AgentForge in action
        </h2>
        {/* Never taller than the window allows, so the whole picture and its controls fit on
            screen, and enough of it shows under the headline for playback to start on arrival. */}
        <div className="relative mx-auto max-w-[min(1240px,max(640px,calc((100svh_-_300px)_*_16_/_9)))]">
          <div
            aria-hidden="true"
            className="absolute -inset-x-6 -top-8 bottom-24 -z-10 rounded-[28px] bg-gradient-to-b from-accent/[0.10] to-transparent blur-2xl"
          />
          <FilmPlayer />
        </div>
        <div className="mx-auto mt-8 max-w-3xl">
          <details className="group rounded-xl border border-line bg-surface-1/60 open:bg-surface-1">
            <summary className="cursor-pointer list-none rounded-xl px-5 py-4 text-sm font-medium text-fg marker:hidden [&::-webkit-details-marker]:hidden">
              <span className="flex items-center justify-between gap-4">
                Read the transcript
                <span
                  aria-hidden="true"
                  className="font-mono text-xs text-subtle transition-transform group-open:rotate-45 motion-reduce:transition-none"
                >
                  +
                </span>
              </span>
            </summary>
            <div className="border-t border-line px-5 pt-4 pb-5">
              {transcript.map((c, i) => (
                <div key={c.chapter} className={i === 0 ? undefined : "mt-5"}>
                  <h3 className="text-eyebrow">{c.chapter}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{c.lines.join(" ")}</p>
                </div>
              ))}
            </div>
          </details>
          <p className="mt-4 text-center text-xs leading-relaxed text-subtle">
            Every screen in the film is a concept preview with synthetic data; the capabilities
            shown are planned and in development. Narrated with a synthetic voice. Original music.
            AgentForge is developed by{" "}
            <Link href="/company" className="text-muted underline underline-offset-2 hover:text-fg">
              {site.owner}
            </Link>
            .
          </p>
        </div>
      </Container>
    </section>
  );
}
