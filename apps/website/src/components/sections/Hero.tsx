import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { ForgeIdeDemo } from "@/components/demos/forge-ide/ForgeIdeDemo";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";

export function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      data-pointer-glow=""
      className="relative overflow-hidden pt-14 pb-6 sm:pt-20"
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
          <span className="rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[11px] tracking-wide text-accent uppercase">
            Private preview
          </span>
          <span className="sm:hidden">The platform is in development</span>
          <span className="hidden sm:inline">
            Phase 0A: the public site is live locally. The platform is in development.
          </span>
          <ArrowRight
            aria-hidden="true"
            className="size-3.5 transition-transform group-hover:translate-x-0.5"
          />
        </Link>

        <h1
          id="hero-title"
          className="text-display text-gradient mx-auto mt-8 max-w-4xl animate-fade-up [animation-delay:80ms]"
        >
          From idea to production, engineered with AI.
        </h1>
        <p className="mx-auto mt-6 max-w-2xl animate-fade-up text-lg leading-relaxed text-muted [animation-delay:160ms] sm:text-xl">
          AgentForge is a governed software engineering platform. Agents take work from requirements
          to architecture, code, tests, review, deployment and monitoring, inside approval gates you
          control, and every step is designed to leave verifiable evidence.
        </p>
        <div className="mt-10 flex animate-fade-up flex-col items-center justify-center gap-3 [animation-delay:240ms] sm:flex-row">
          <ButtonLink href="/product" size="lg" data-magnetic="">
            Explore the platform
            <ArrowRight aria-hidden="true" className="size-4" />
          </ButtonLink>
          <ButtonLink href="#lifecycle" variant="secondary" size="lg" data-magnetic="">
            Preview the experience
          </ButtonLink>
        </div>
      </Container>

      <Container size="wide" className="mt-16 animate-fade-up [animation-delay:360ms] sm:mt-20">
        <div className="relative">
          <div
            aria-hidden="true"
            className="absolute -inset-x-6 -top-8 bottom-24 -z-10 rounded-[28px] bg-gradient-to-b from-accent/[0.10] to-transparent blur-2xl"
          />
          <ForgeIdeDemo />
        </div>
      </Container>
    </section>
  );
}
