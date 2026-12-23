/** The API's organization `status`, in words (state S3). Only the API sets it. */
export type OrgStatus = "active" | "suspended" | "pending_deletion";

export const ORG_STATUS_LABELS: Record<OrgStatus, string> = {
  active: "Active",
  suspended: "Suspended",
  pending_deletion: "Scheduled for deletion",
};

/** A suffix for a line that names the organization: nothing when it is active. */
export function orgStatusNote(status: OrgStatus | undefined): string {
  return !status || status === "active" ? "" : ` · ${ORG_STATUS_LABELS[status]}`;
}
