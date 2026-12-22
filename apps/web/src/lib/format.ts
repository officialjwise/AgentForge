/** Deterministic date formatting (UTC, fixed locale) so server and client render the same text. */
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatDate(iso: string): string {
  return dateFormat.format(new Date(iso));
}

/** "3 hours ago", "2 days ago" relative to a reference instant. Coarse on purpose. */
export function formatRelative(iso: string, now: string): string {
  const seconds = Math.round((new Date(now).getTime() - new Date(iso).getTime()) / 1000);
  if (seconds < 0) return formatDate(iso);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days} d ago`;
  return formatDate(iso);
}
