"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { FLOW_META, FLOWS } from "../../auth/flows";
import { PageHeader, ServiceNotice } from "../../ui/kit";

/** Index of the staff authentication walkthroughs. Each opens outside the console shell. */
export function WalkthroughsScreen() {
  return (
    <div className="stack">
      <PageHeader
        panelId="walkthroughs"
        title="Session walkthroughs"
        lede="The staff sign-in, step-up and session screens, as synthetic walkthroughs. None collects a credential, and none reuses a customer login."
      />
      <ServiceNotice panelId="walkthroughs" />
      <div className="walk-grid">
        {FLOWS.map((f) => {
          const m = FLOW_META[f];
          const Icon = m.icon;
          return (
            <Link key={f} href={`/auth/${f}`} className="walk-tile">
              <span className="walk-tile-head">
                <Icon size={18} aria-hidden="true" />
                <span className="font-medium">{m.title}</span>
                <ArrowUpRight size={14} aria-hidden="true" className="walk-go" />
              </span>
              <p>{m.summary}</p>
              <span className="mono subtle" style={{ fontSize: "var(--af-text-2xs)" }}>
                /auth/{f}
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
