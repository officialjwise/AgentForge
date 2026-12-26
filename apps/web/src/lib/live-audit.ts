import type { AuditEvent } from "@/api/audit";

/**
 * Words for the live Recent activity page, from the audit trail's own names. A name the app does
 * not know is shown as the server wrote it, never guessed into something else.
 */

/** The type filter: the part of an action before the dot, as the contract's `action` takes it. */
export const AUDIT_TYPES = [
  { value: "all", label: "All activity" },
  { value: "member", label: "Members" },
  { value: "invitation", label: "Invitations" },
  { value: "team", label: "Teams" },
  { value: "project", label: "Projects" },
  { value: "environment", label: "Environments" },
  { value: "setting", label: "Settings" },
  { value: "service_identity", label: "API keys" },
  { value: "organization", label: "Organization" },
  { value: "support_access", label: "Support access" },
  { value: "support", label: "Read by support" },
] as const;
export type AuditType = (typeof AUDIT_TYPES)[number]["value"];

/** The roles that hold `audit.read` in the permission matrix; a unit test holds this to it. */
export const AUDIT_READER_ROLES = ["org_owner", "org_admin", "security_admin", "auditor"] as const;
export const AUDIT_READERS_TEXT =
  "Owners, admins, security admins and auditors can read the audit trail.";

export const AUDIT_OUTCOMES = [
  { value: "all", label: "Allowed and refused" },
  { value: "allowed", label: "Allowed" },
  { value: "denied", label: "Refused" },
] as const;
export type AuditOutcomeFilter = (typeof AUDIT_OUTCOMES)[number]["value"];

/** What an allowed entry did, after the actor's name. */
const ACTION_TEXT: Record<string, string> = {
  "account.updated": "changed their account",
  "member.role_changed": "changed a member’s role",
  "member.removed": "removed a member",
  "member.left": "left the organization",
  "invitation.created": "invited someone",
  "invitation.resent": "sent an invitation again",
  "invitation.revoked": "withdrew an invitation",
  "team.created": "created a team",
  "team.updated": "changed a team",
  "team.deleted": "deleted a team",
  "team.member_added": "added someone to a team",
  "team.member_removed": "removed someone from a team",
  "project.created": "created a project",
  "project.updated": "changed a project",
  "project.member_set": "gave someone a project role",
  "project.member_removed": "removed someone from a project",
  "environment.created": "created an environment",
  "environment.updated": "changed an environment",
  "environment.deleted": "deleted an environment",
  "setting.changed": "changed a setting",
  "service_identity.created": "created an API key",
  "service_identity.updated": "changed an API key",
  "service_identity.credential_issued": "issued a new credential for an API key",
  "service_identity.disabled": "disabled an API key",
  "organization.updated": "changed the organization",
  "organization.converted": "changed the organization’s type",
  "support_access.granted": "granted support access",
  "support_access.declined": "declined support access",
  "support_access.revoked": "ended support access",
  "support.read": "read in this organization as support",
};

/** The words for an entry's action, or null when the app does not know the name. */
export function auditActionText(action: string): string | null {
  return ACTION_TEXT[action] ?? null;
}

/** Who did it, as the entry says. A missing name is said plainly, never filled in. */
export function auditActorName(actor: AuditEvent["actor"]): string {
  if (actor.name) return actor.name;
  switch (actor.type) {
    case "platform":
      return "AgentForge staff";
    case "service":
      return "An API key";
    case "system":
      return "AgentForge";
    case "user":
      return "A person with no name on record";
    default:
      return "Unknown";
  }
}

/** A short note on who the actor is, beside the name, when the name alone does not say it. */
export function auditActorNote(actor: AuditEvent["actor"]): string | null {
  if (actor.type === "platform") return "AgentForge staff";
  if (actor.type === "service") return "API key";
  return null;
}

/** The plain values of an entry's details, as text. Nested values are named, not unpacked. */
export function auditDetails(details: AuditEvent["details"]): { key: string; value: string }[] {
  return Object.entries(details).map(([key, value]) => ({
    key,
    value:
      value === null
        ? "none"
        : typeof value === "string" || typeof value === "number" || typeof value === "boolean"
          ? String(value)
          : Array.isArray(value) &&
              value.every((v) => typeof v === "string" || typeof v === "number")
            ? value.join(", ")
            : "(more than one value)",
  }));
}
