import type { Metadata } from "next";
import { Check, Minus } from "lucide-react";
import { PageHero } from "@/components/page/PageHero";
import { CtaBand } from "@/components/sections/CtaBand";
import { Faq } from "@/components/sections/Faq";
import { PricingCards } from "@/components/sections/PricingCards";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { Section, SectionHeading } from "@/components/ui/Section";
import { faq } from "@/content/faq";
import { comparison, plans } from "@/content/pricing";
import { pageMetadata } from "@/lib/metadata";
import { ScrollRegion } from "@/components/ui/ScrollRegion";

export const metadata: Metadata = pageMetadata({
  title: "Pricing",
  description:
    "Planned AgentForge plans: Free, Pro, Teams and Enterprise. Prices, quotas and trials have not been set and nothing can be purchased yet.",
  path: "/pricing",
});

function Cell({ value }: { value: boolean | string }) {
  if (value === true)
    return <Check aria-label="Included" className="size-4 text-accent" strokeWidth={2} />;
  if (value === false) return <Minus aria-label="Not included" className="size-4 text-subtle" />;
  return <span className="text-[13px] text-fg/85">{value}</span>;
}

export default function PricingPage() {
  return (
    <>
      <PageHero
        eyebrow="Pricing"
        status="planned"
        title="Plans for every stage of adoption."
        lead="These tiers are working plans. Prices, currencies, quotas, trials and the payment provider need owner approval, so no prices are shown and nothing can be bought yet."
        align="center"
      />

      <section aria-label="Plans" className="pb-16">
        <Container size="wide">
          <PricingCards headingLevel="h2" />
          <Callout
            className="mx-auto mt-8 max-w-3xl text-center"
            title="No checkout, no trials, no charges"
          >
            There is no payment flow on this site. When plans launch, checkout will use a hosted
            payment provider and entitlements will be granted only by the server after a verified
            payment event.
          </Callout>
        </Container>
      </section>

      <Section
        id="compare"
        labelledBy="compare-title"
        divider
        containerSize="wide"
        className="scroll-mt-16"
      >
        <SectionHeading
          id="compare-title"
          eyebrow="Compare"
          title="Planned plan comparison."
          lead="Subject to change before launch."
        />
        <ScrollRegion label="Plan comparison" className="mt-10 rounded-2xl border border-line">
          <table className="w-full min-w-[720px] table-fixed text-left text-sm">
            <caption className="sr-only">Planned feature comparison across plans</caption>
            <thead className="sticky top-0 bg-surface-1">
              <tr>
                <th scope="col" className="w-[34%] px-5 py-4 font-medium text-fg">
                  Feature
                </th>
                {plans.map((p) => (
                  <th key={p.id} scope="col" className="w-[16.5%] px-5 py-4 font-medium text-fg">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            {comparison.map((group) => (
              <tbody key={group.group} className="divide-y divide-line border-t border-line">
                <tr>
                  <th
                    scope="colgroup"
                    colSpan={5}
                    className="bg-bg-raised px-5 py-3 text-left font-mono text-[11px] tracking-wider text-subtle uppercase"
                  >
                    {group.group}
                  </th>
                </tr>
                {group.rows.map((row) => (
                  <tr key={row.feature}>
                    <th scope="row" className="px-5 py-3.5 font-normal text-fg/90">
                      {row.feature}
                    </th>
                    {plans.map((p) => (
                      <td key={p.id} className="px-5 py-3.5">
                        <Cell value={row.values[p.id]} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </ScrollRegion>
      </Section>

      <Section labelledBy="pricing-faq-title" divider containerSize="wide">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-16">
          <SectionHeading id="pricing-faq-title" eyebrow="Questions" title="Before you ask." />
          <Faq items={faq} />
        </div>
      </Section>

      <CtaBand />
    </>
  );
}
