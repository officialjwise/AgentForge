import { formatDate, formatRelative } from "@/lib/format";

/** A time as "3 h ago", with the full date on hover. Shared by the preview and the live app. */
export function Time({ iso, now }: { iso: string | null; now: string }) {
  if (!iso) return <span className="subtle">Unknown time</span>;
  return (
    <time dateTime={iso} title={formatDate(iso)}>
      {formatRelative(iso, now)}
    </time>
  );
}
