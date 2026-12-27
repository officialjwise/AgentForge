import { Clock } from "lucide-react";
import Link from "next/link";
import { EmptyState, Panel, PanelBody } from "@agentforge/ui/react";
import { PageHeader } from "@/components/workspace/page-parts";
import { PLANNED_SOURCE_TEXT, type PlannedSection } from "@/lib/planned-sections";

/**
 * A workspace page that no service provides yet, inside the organization's frame. It says what the
 * page will show and what has to be connected first. It holds no sample rows and no control that
 * would do nothing; its one link goes to a page that works.
 */
export function LivePlannedSection({
  section,
  orgSlug,
}: {
  section: PlannedSection;
  orgSlug: string;
}) {
  const projects = `/${orgSlug}/projects`;
  return (
    <div className="stack">
      <PageHeader title={section.title} lede={section.shows} />
      <Panel>
        <PanelBody>
          <EmptyState
            icon={<Clock size={22} />}
            title="Not available yet"
            actions={
              <Link href={projects} className="af-btn" data-variant="secondary">
                Go to Projects
              </Link>
            }
          >
            {PLANNED_SOURCE_TEXT[section.source]}
            {section.partly ? ` ${section.partly}` : ""}
          </EmptyState>
        </PanelBody>
      </Panel>
    </div>
  );
}
