import { ArrowRight } from "lucide-react";
import { AgentCore } from "@/components/agent/AgentCore";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";

export function CtaBand({
  title = "Follow the build, phase by phase.",
  lead = "AgentForge is in development. The changelog records what has actually shipped, and every product page says what is planned.",
}: {
  title?: string;
  lead?: string;
}) {
  return (
    <section
      aria-labelledby="cta-title"
      data-pointer-glow=""
      className="relative overflow-hidden border-t border-line py-24 sm:py-32"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="bg-dots mask-radial absolute inset-0 opacity-50" />
        <div className="pointer-dots absolute inset-0" />
        <div className="absolute bottom-[-320px] left-1/2 h-[520px] w-[900px] -translate-x-1/2 rounded-full bg-accent/[0.12] blur-[120px]" />
      </div>
      <Container className="text-center">
        <div className="motion-settle relative mx-auto mb-8 w-fit">
          <div
            aria-hidden="true"
            className="absolute top-1/2 left-1/2 size-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/20 blur-3xl"
          />
          <AgentCore state="idle" size={112} float className="relative" />
        </div>
        <h2 id="cta-title" className="text-headline text-gradient mx-auto max-w-3xl">
          {title}
        </h2>
        <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-muted">{lead}</p>
        <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <ButtonLink href="/early-access" size="lg" data-magnetic="">
            Request early access
            <ArrowRight aria-hidden="true" className="size-4" />
          </ButtonLink>
          <ButtonLink href="/changelog" variant="secondary" size="lg">
            Read the changelog
          </ButtonLink>
        </div>
      </Container>
    </section>
  );
}
