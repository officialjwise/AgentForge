// Every event this service publishes besides tenant.created, with the schema of its data.
import caseCreated from "@agentforge/contracts/events/case.created.v1.schema.json";
import handoverApproved from "@agentforge/contracts/events/case.handover.approved.v1.schema.json";
import handoverRequested from "@agentforge/contracts/events/case.handover.requested.v1.schema.json";
import caseMemberAdded from "@agentforge/contracts/events/case.member.added.v1.schema.json";
import entitlementChanged from "@agentforge/contracts/events/entitlement.changed.v1.schema.json";
import evidenceAccessed from "@agentforge/contracts/events/evidence.accessed.v1.schema.json";
import exportApproved from "@agentforge/contracts/events/evidence.export.approved.v1.schema.json";
import exportRequested from "@agentforge/contracts/events/evidence.export.requested.v1.schema.json";
import membershipGranted from "@agentforge/contracts/events/membership.granted.v1.schema.json";
import membershipRevoked from "@agentforge/contracts/events/membership.revoked.v1.schema.json";
import organizationConverted from "@agentforge/contracts/events/organization.converted.v1.schema.json";
import organizationCreated from "@agentforge/contracts/events/organization.created.v1.schema.json";
import projectCreated from "@agentforge/contracts/events/project.created.v1.schema.json";
import roleGranted from "@agentforge/contracts/events/role.granted.v1.schema.json";
import roleRevoked from "@agentforge/contracts/events/role.revoked.v1.schema.json";
import serviceCreated from "@agentforge/contracts/events/service_identity.created.v1.schema.json";
import serviceDisabled from "@agentforge/contracts/events/service_identity.disabled.v1.schema.json";
import sessionRevoked from "@agentforge/contracts/events/session.revoked.v1.schema.json";
import tenantReinstated from "@agentforge/contracts/events/tenant.reinstated.v1.schema.json";
import tenantSuspended from "@agentforge/contracts/events/tenant.suspended.v1.schema.json";
// The subject is what the event is about. Events with the same subject arrive in order.
export const events = {
  "case.created": { subject: "case", data: caseCreated },
  "case.handover.approved": { subject: "case", data: handoverApproved },
  "case.handover.requested": { subject: "case", data: handoverRequested },
  "case.member.added": { subject: "case", data: caseMemberAdded },
  "entitlement.changed": { subject: "tenant", data: entitlementChanged },
  "evidence.accessed": { subject: "case", data: evidenceAccessed },
  "evidence.export.approved": { subject: "case", data: exportApproved },
  "evidence.export.requested": { subject: "case", data: exportRequested },
  "membership.granted": { subject: "organization", data: membershipGranted },
  "membership.revoked": { subject: "organization", data: membershipRevoked },
  "organization.converted": { subject: "organization", data: organizationConverted },
  "organization.created": { subject: "organization", data: organizationCreated },
  "project.created": { subject: "project", data: projectCreated },
  "role.granted": { subject: "organization", data: roleGranted },
  "role.revoked": { subject: "organization", data: roleRevoked },
  "service_identity.created": { subject: "service_identity", data: serviceCreated },
  "service_identity.disabled": { subject: "service_identity", data: serviceDisabled },
  "session.revoked": { subject: "user", data: sessionRevoked },
  "tenant.reinstated": { subject: "tenant", data: tenantReinstated },
  "tenant.suspended": { subject: "tenant", data: tenantSuspended },
} as const;
export type EventType = keyof typeof events;
