import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { site } from "@/lib/site";

/** Headline and calls to action. The product film (FilmSection) follows as the hero's visual. */
export function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      data-pointer-glow=""
      className="relative overflow-hidden pt-10 pb-8 sm:pt-12 sm:pb-9"
    >
      {/* Backdrop: dotted grid, accent dots revealed around the pointer, and a restrained glow. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="bg-dots mask-radial absolute inset-0 opacity-60" />
        <div className="pointer-dots absolute inset-0" />
        <div className="absolute top-[-280px] left-1/2 h-[560px] w-[980px] -translate-x-1/2 rounded-full bg-accent/[0.13] blur-[110px]" />
      </div>

      <Container className="text-center">
        <Link
          href="/changelog"
          className="group mx-auto inline-flex animate-fade-up items-center gap-2 rounded-full border border-line-strong bg-surface-1/70 py-1 pr-3 pl-1 text-[13px] text-muted backdrop-blur transition-colors hover:text-fg"
        >
          <span className="rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[11px] tracking-wide whitespace-nowrap text-accent uppercase">
            Private preview
          </span>
          <span className="sm:hidden">Platform in development</span>
          <span className="hidden sm:inline">
            This website is the first delivered piece. The platform is in development.
          </span>
          <ArrowRight
            aria-hidden="true"
            className="size-3.5 transition-transform group-hover:translate-x-0.5"
          />
        </Link>

        <h1
          id="hero-title"
          className="text-display text-gradient mx-auto mt-6 max-w-4xl animate-fade-up [animation-delay:80ms]"
        >
          From idea to production, engineered with AI.
        </h1>
        <p className="mx-auto mt-5 max-w-3xl animate-fade-up text-lg leading-relaxed text-muted [animation-delay:160ms] sm:text-xl">
          AgentForge is a governed platform where teams and AI agents plan, build, test, ship and
          monitor software together, inside approval gates you control. Every step is designed to
          leave evidence you can verify.
        </p>
        <div className="mt-8 flex animate-fade-up flex-col items-center justify-center gap-3 [animation-delay:240ms] sm:flex-row">
          <ButtonLink href="/product" size="lg" data-magnetic="">
            Explore product
            <ArrowRight aria-hidden="true" className="size-4" />
          </ButtonLink>
          <ButtonLink href="#lifecycle" variant="secondary" size="lg" data-magnetic="">
            Preview experience
          </ButtonLink>
        </div>
        <p className="mt-5 animate-fade-up font-mono text-[11.5px] tracking-[0.08em] text-subtle uppercase [animation-delay:300ms]">
          Developed by <span className="text-muted">{site.owner}</span>
        </p>
      </Container>
    </section>
  );
}
